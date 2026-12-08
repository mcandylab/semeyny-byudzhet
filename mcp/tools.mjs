// What the agent can do with the budget: read the plan, envelopes and history,
// record purchases, deposits and transfers, and undo its own operations.
// Salary, regular expenses, goals and envelopes change only in the app.

import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import { BudgetError } from "./budget.mjs";

const INSTRUCTIONS = `Семейный бюджет. Суммы в рублях, даты в формате YYYY-MM-DD по московскому времени.

Зарплата приходит двумя выплатами: 20-го числа за 1–15 число месяца и 5-го числа следующего месяца за 16-е и до конца. Если день выплаты выходной, деньги приходят в ближайший рабочий день раньше. С каждой выплаты оплачиваются регулярные расходы, десятина и план по целям. Что остаётся, называется свободным остатком (freeAfterGoals): это число на главном экране приложения.

Деньги семьи разложены по конвертам. Покупка списывает деньги из конверта, пополнение добавляет, перевод перекладывает из одного конверта в другой. Потратить больше, чем лежит в конверте, нельзя.

Агент может записывать операции и отменять операции, которые записал сам. Зарплату, регулярные расходы, цели и сами конверты меняют в приложении. Если по запросу непонятно, из какого конверта платить, сначала спросите. После записи сообщите новый остаток конверта.`;

const DATE = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, "Дата в формате YYYY-MM-DD");
const MONTH = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Месяц в формате YYYY-MM");
const READ_ONLY = { readOnlyHint: true, openWorldHint: false };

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
    description: "Какая выплата сейчас кормит семью и до какой даты; зарплата этой выплаты, регулярные расходы с неё, десятина, план по целям, свободный остаток (freeAfterGoals, как на главном экране), бюджет на продукты в день и сколько всего денег в конвертах (по каждому конверту — list_envelopes).",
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

  tool("list_operations", {
    title: "История операций",
    description: "Покупки, пополнения и переводы, новые сначала: дата, сумма, конверт, кто записал. byAgent: true — операцию записал агент, её можно отменить через undo_operation.",
    inputSchema: z.object({
      envelope: z.string().optional().describe("Название или id конверта: операции из него и переводы в него"),
      type: z.enum(["purchase", "deposit", "transfer"]).optional().describe("purchase — покупка, deposit — пополнение, transfer — перевод"),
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
    description: "Записывает покупку (деньги уходят из конверта), пополнение (деньги приходят в конверт) или перевод из конверта в конверт и возвращает новые остатки. Конверт можно назвать по имени. Потратить или перевести больше остатка нельзя.",
    inputSchema: z.object({
      type: z.enum(["purchase", "deposit", "transfer"]).describe("purchase — покупка, deposit — пополнение, transfer — перевод"),
      envelope: z.string().min(1).describe("Конверт, из которого тратят или переводят, или который пополняют: название или id"),
      toEnvelope: z.string().min(1).optional().describe("Для перевода: конверт, куда переводят"),
      amount: z.number().positive().max(100000000).describe("Сумма в рублях, до копеек"),
      name: z.string().max(200).optional().describe("Что купили или зачем пополнили, например «Продукты в Ленте»"),
      date: DATE.optional().describe("Дата операции. По умолчанию сегодня"),
      days: z.number().int().min(0).max(366).optional().describe("Для покупки: на сколько дней её хватит, например продукты на 3 дня")
    }).refine(value => value.type !== "transfer" || value.toEnvelope, {
      message: "Для перевода укажите toEnvelope", path: ["toEnvelope"]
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
