// What the agent can do with the budget: read the plan, envelopes, accounts and
// history, record purchases, deposits and transfers, and undo its own operations.
// Salary, regular expenses, goals, envelopes and accounts change only in the app.

import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import { BudgetError } from "./budget.mjs";

const INSTRUCTIONS = `Семейный бюджет. Суммы в рублях с копейками (до двух знаков после точки: 349.9 — это 349 ₽ 90 коп.), даты в формате YYYY-MM-DD по московскому времени.

Зарплата приходит двумя выплатами: 20-го числа за 1–15 число месяца и 5-го числа следующего месяца за 16-е и до конца. Если день выплаты выходной, деньги приходят в ближайший рабочий день раньше. С каждой выплаты оплачиваются регулярные расходы, десятина и план по целям. Что остаётся по плану — freeAfterGoals. Когда семья записала, сколько пришло на самом деле, в received лежит фактическая выплата: received.left — свободный остаток на главном экране приложения. Если received пустой, выплату ещё не указали.

Деньги семьи разложены по конвертам: конверт говорит, на что отложены деньги. Счёт говорит, где они лежат: карта, наличные, банковский счёт. Каждый рубль лежит в одном конверте и на одном счёте, поэтому сумма счетов равна сумме конвертов. Покупка списывает деньги из конверта и со счёта, пополнение добавляет в конверт и на счёт. Перевод перекладывает деньги из конверта в конверт (счета не меняются) или со счёта на счёт (конверты не меняются). Потратить больше, чем лежит в конверте или на счёте, нельзя.

Агент может записывать операции и отменять операции, которые записал сам. Зарплату, регулярные расходы, цели, конверты и счета меняют в приложении. Если по запросу непонятно, из какого конверта платить, сначала спросите. Если не сказано, с какого счёта, операция пойдёт через основной счёт — первый в list_accounts. После записи сообщите новые остатки.`;

const DATE = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, "Дата в формате YYYY-MM-DD");
const MONTH = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Месяц в формате YYYY-MM");
const READ_ONLY = { readOnlyHint: true, openWorldHint: false };
// Rubles with at most two digits of kopecks. 0.29 * 100 is 28.999999999999996, hence the tolerance.
const AMOUNT = z.number().positive().max(100000000)
  .refine(value => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, "Не больше двух знаков после точки: копейки");

// Tool answers are JSON for the agent; refusals of the budget come back as tool errors it can read.
function answer(run, log) {
  return async args => {
    try {
      return { content: [{ type: "text", text: JSON.stringify(await run(args ?? {}), null, 2) }] };
    } catch (error) {
      if (error instanceof BudgetError) return { isError: true, content: [{ type: "text", text: error.message }] };
      log(error);
      return { isError: true, content: [{ type: "text", text: "Сервер MCP не смог выполнить запрос, попробуйте позже" }] };
    }
  };
}

export function createBudgetServer(budget, { version, log = console.error }) {
  const server = new McpServer({ name: "semeyny-byudzhet", title: "Семейный бюджет", version }, { instructions: INSTRUCTIONS });
  const tool = (name, config, run) => server.registerTool(name, config, answer(run, log));

  tool("budget_summary", {
    title: "Сводка на текущую выплату",
    description: "Какая выплата сейчас кормит семью и до какой даты; зарплата этой выплаты, регулярные расходы с неё, десятина, план по целям, остаток по плану (freeAfterGoals), фактическая выплата и что от неё осталось (received.left — свободный остаток на главном экране; null, если выплату ещё не указали), бюджет на продукты в день, сколько всего денег в конвертах (по каждому конверту — list_envelopes) и на каких счетах они лежат.",
    inputSchema: z.object({
      date: DATE.optional().describe("День, для которого нужна сводка. По умолчанию сегодня")
    }),
    annotations: READ_ONLY
  }, args => budget.summary(args));

  tool("month_plan", {
    title: "План месяца",
    description: "План календарного месяца по обеим выплатам: 20-го (за 1–15 число) и 5-го следующего месяца (за 16-е и до конца). Зарплата, рабочие дни, расходы, десятина, цели и свободный остаток каждой выплаты.",
    inputSchema: z.object({ month: MONTH.describe("Месяц, например 2026-12") }),
    annotations: READ_ONLY
  }, args => budget.monthPlan(args));

  tool("list_envelopes", {
    title: "Конверты",
    description: "Конверты с остатками и общая сумма. Архивные конверты показываются только по запросу.",
    inputSchema: z.object({ includeArchived: z.boolean().optional().describe("Показать и архивные конверты") }),
    annotations: READ_ONLY
  }, args => budget.envelopes(args));

  tool("list_accounts", {
    title: "Счета",
    description: "Где лежат деньги: карты, наличные, банковские счета с остатками и общая сумма, она равна сумме конвертов. Первый счёт — основной. Архивные счета показываются только по запросу.",
    inputSchema: z.object({ includeArchived: z.boolean().optional().describe("Показать и архивные счета") }),
    annotations: READ_ONLY
  }, args => budget.accounts(args));

  tool("list_operations", {
    title: "История операций",
    description: "Покупки, пополнения и переводы, новые сначала: дата, сумма, конверт, счёт, кто записал. byAgent: true — операцию записал агент, её можно отменить через undo_operation.",
    inputSchema: z.object({
      envelope: z.string().optional().describe("Название или id конверта: операции из него и переводы в него"),
      account: z.string().optional().describe("Название или id счёта: операции с ним и переводы на него"),
      type: z.enum(["purchase", "deposit", "transfer", "account_transfer"]).optional().describe("purchase — покупка, deposit — пополнение, transfer — перевод между конвертами, account_transfer — перевод между счетами"),
      from: DATE.optional().describe("С этого дня включительно"),
      to: DATE.optional().describe("По этот день включительно"),
      search: z.string().max(100).optional().describe("Часть названия операции"),
      limit: z.number().int().min(1).max(200).optional().describe("Сколько операций вернуть, по умолчанию 30")
    }),
    annotations: READ_ONLY
  }, args => budget.operations(args));

  tool("list_goals", {
    title: "Цели",
    description: "Цели накоплений: сколько нужно, сколько отложено, сколько осталось, план в месяц, с какой выплаты откладывать и срок.",
    inputSchema: z.object({ includeClosed: z.boolean().optional().describe("Показать и закрытые цели") }),
    annotations: READ_ONLY
  }, args => budget.goals(args));

  tool("list_expenses", {
    title: "Регулярные расходы",
    description: "Регулярные расходы: сумма, с какой выплаты (5 или 20) оплачиваются, категория и отмечены ли оплаченными в этом месяце.",
    inputSchema: z.object({ month: MONTH.optional().describe("Месяц для отметок об оплате. По умолчанию текущий") }),
    annotations: READ_ONLY
  }, ({ month }) => budget.expenses({ month: month || budget.today().slice(0, 7) }));

  tool("record_operation", {
    title: "Записать операцию",
    description: "Записывает покупку (деньги уходят из конверта и со счёта), пополнение (деньги приходят в конверт и на счёт), перевод из конверта в конверт или перевод со счёта на счёт и возвращает новые остатки. Конверт и счёт можно назвать по имени. Потратить или перевести больше остатка нельзя.",
    inputSchema: z.object({
      type: z.enum(["purchase", "deposit", "transfer", "account_transfer"]).describe("purchase — покупка, deposit — пополнение, transfer — перевод между конвертами, account_transfer — перевод между счетами"),
      envelope: z.string().min(1).optional().describe("Конверт, из которого тратят или переводят, или который пополняют: название или id. Не нужен для перевода между счетами"),
      toEnvelope: z.string().min(1).optional().describe("Для перевода между конвертами: конверт, куда переводят"),
      account: z.string().min(1).optional().describe("Счёт, с которого платят или переводят, или на который пришли деньги: название или id. Для покупки и пополнения по умолчанию основной счёт"),
      toAccount: z.string().min(1).optional().describe("Для перевода между счетами: счёт, куда переводят"),
      amount: AMOUNT.describe("Сумма в рублях, копейки после точки: 1250.5 — это 1 250 ₽ 50 коп."),
      name: z.string().max(200).optional().describe("Что купили или зачем пополнили, например «Продукты в Ленте»"),
      date: DATE.optional().describe("Дата операции. По умолчанию сегодня"),
      days: z.number().int().min(0).max(366).optional().describe("Для покупки: на сколько дней её хватит, например продукты на 3 дня")
    }).refine(value => value.type === "account_transfer" || value.envelope, {
      message: "Укажите конверт", path: ["envelope"]
    }).refine(value => value.type !== "transfer" || value.toEnvelope, {
      message: "Для перевода между конвертами укажите toEnvelope", path: ["toEnvelope"]
    }).refine(value => value.type !== "account_transfer" || (value.account && value.toAccount), {
      message: "Для перевода между счетами укажите account и toAccount", path: ["toAccount"]
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  }, args => budget.record(args));

  tool("undo_operation", {
    title: "Отменить операцию",
    description: "Отменяет операцию, которую записал агент: деньги возвращаются туда, где были, операция удаляется из истории. id берите из record_operation или list_operations. Операции людей отменяют в приложении.",
    inputSchema: z.object({ id: z.string().min(1).max(32).describe("id операции") }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }
  }, args => budget.undo(args));

  return server;
}
