<script setup>
import { isGoalDate, normalizeGoalSchedule, sumGoalSchedule } from "~/utils/budget";
import { fmtPrecise, longDate, parseAmount, shortDate } from "~/utils/family";

const props = defineProps({ data: { type: Object, default: null } });
const emit = defineEmits(["close", "done"]);

const budget = useFamilyBudget();
const goal = props.data?.id ? props.data : null;
const initialSaved = ref(goal?.saved || 0);
const selectedEntry = ref("");
const liveGoal = computed(() => budget.goals.find(item => item.id === goal?.id));
const form = reactive({
  name: goal?.name || "",
  target: goal?.target ? fmtPrecise(goal.target) : "",
  saved: initialSaved.value ? fmtPrecise(initialSaved.value) : "",
  dueDate: goal?.dueDate || ""
});
const draft = ref(goal && !goal.schedule ? null : (goal?.schedule || []).map(item => ({
  id: item.id, date: item.date, amount: fmtPrecise(item.amount)
})));
const confirming = ref("");
const busy = ref(false);

const target = computed(() => parseAmount(form.target));
const saved = computed(() => parseAmount(form.saved));
const percent = computed(() => (target.value ? Math.min(100, Math.round(saved.value / target.value * 100)) : 0));
const savedWidth = computed(() => (target.value ? Math.min(100, saved.value / target.value * 100) : 0));
const schedule = computed(() => draft.value?.map(item => ({ id: item.id, date: item.date, amount: parseAmount(item.amount) })));
const planned = computed(() => sumGoalSchedule(schedule.value || []));
const progress = computed(() => goal ? budget.getGoalScheduleProgress(schedule.value || [], goal) : []);
const installments = computed(() => (draft.value || []).map((entry, index) => {
  const paid = progress.value[index]?.paid || 0;
  const done = progress.value[index]?.done;
  const savedEntry = liveGoal.value?.schedule?.find(item => item.id === entry.id);
  const canDeposit = savedEntry?.date === entry.date && savedEntry?.amount === schedule.value[index].amount && !done;
  return { entry, paid, canDeposit, state: done ? "done" : paid ? "part" : "pending" };
}));
const canSave = computed(() => form.name.trim() && !busy.value
  && (!schedule.value || schedule.value.every(item =>
    isGoalDate(item.date) && item.amount > 0 && Number.isSafeInteger(Math.round(item.amount * 100))
  )));

function addEntry() {
  const amount = !draft.value && goal?.planned ? fmtPrecise(goal.planned) : "";
  draft.value ||= [];
  draft.value.push({ id: crypto.randomUUID(), date: "", amount });
}

function depositDone() {
  const nextSaved = liveGoal.value?.saved ?? initialSaved.value;
  const draftAdjustment = saved.value - initialSaved.value;
  initialSaved.value = nextSaved;
  const updated = Math.max(0, nextSaved + draftAdjustment);
  form.saved = updated ? fmtPrecise(updated) : "";
  selectedEntry.value = "";
  budget.notify("Взнос отложен");
}

function openPicker(event) {
  try {
    event.target.showPicker?.();
  } catch {}
}

async function save() {
  if (!canSave.value) return;
  busy.value = true;
  const entries = normalizeGoalSchedule(schedule.value);
  const changedSchedule = entries !== null && JSON.stringify(entries) !== JSON.stringify(goal?.schedule);
  const done = await budget.saveGoal({
    id: goal?.id, ...form, target: target.value, saved: goal && saved.value === initialSaved.value ? undefined : saved.value,
    schedule: changedSchedule ? entries : undefined
  });
  busy.value = false;
  if (done) emit("done", goal ? "Цель сохранена" : "Цель добавлена");
}

async function act(kind) {
  if (kind !== "reopen" && confirming.value !== kind) {
    confirming.value = kind;
    return;
  }
  busy.value = true;
  const done = kind === "delete" ? await budget.deleteGoal(goal.id) : await budget.setGoalClosed(goal.id, kind === "close");
  busy.value = false;
  if (done) emit("done", { close: `Цель «${goal.name}» закрыта`, reopen: `Цель «${goal.name}» снова активна`, delete: `Цель «${goal.name}» удалена` }[kind]);
}
</script>

<template>
  <MobileGoalDepositSheet v-if="selectedEntry" :goal-id="goal.id" :entry-id="selectedEntry" @close="selectedEntry = ''" @done="depositDone" />
  <MobileSheet v-else :title="goal ? goal.name : 'Новая цель'" :eyebrow="goal?.closed ? 'Закрытая цель' : goal ? (goal.dueDate ? `к ${longDate(goal.dueDate)}` : 'Без срока') : 'Планы и накопления'" tall @close="$emit('close')">
    <div v-if="target" class="m-goal-sheet-head">
      <div class="m-goal-sheet-amount">
        <b><MobileMoney :value="saved" precise /></b><span>из {{ fmtPrecise(target) }} ₽</span><em>{{ percent }}%</em>
      </div>
      <span class="m-goal-bar m-goal-bar--lg">
        <i class="m-goal-saved" :style="{ width: savedWidth + '%' }" />
      </span>
      <div class="m-goal-legend">
        <span><i class="m-legend-dot" style="background: var(--m-purple-light)" />Отложено {{ fmtPrecise(saved) }} ₽</span>
      </div>
    </div>

    <label class="m-field">
      <span class="m-field-label">Название</span>
      <input v-model="form.name" class="m-input" maxlength="200" placeholder="Например, отпуск">
    </label>
    <div class="m-field-grid">
      <label class="m-field">
        <span class="m-field-label">Нужно всего</span>
        <span class="m-input-suffix"><input v-model="form.target" class="m-input" inputmode="decimal" placeholder="0"><span>₽</span></span>
      </label>
      <label class="m-field">
        <span class="m-field-label">Уже отложено</span>
        <span class="m-input-suffix"><input v-model="form.saved" class="m-input" inputmode="decimal" placeholder="0"><span>₽</span></span>
      </label>
    </div>

    <div class="m-field">
      <span class="m-field-label">Срок</span>
      <div class="m-inline">
        <label class="m-input m-input--button m-input--date">
          <MobileIcon name="calendar" :size="20" /><span>{{ form.dueDate ? longDate(form.dueDate) : 'Без срока' }}</span><MobileIcon name="chevron-right" :size="18" />
          <input v-model="form.dueDate" class="m-date-input" type="date" aria-label="Срок цели" @click="openPicker">
        </label>
        <button v-if="form.dueDate" class="m-chip m-chip--button" type="button" @click="form.dueDate = ''">Без срока</button>
      </div>
    </div>

    <section v-if="!goal?.closed || draft?.length" class="m-field" aria-labelledby="goal-schedule-heading">
      <div class="m-goal-schedule-head">
        <h3 id="goal-schedule-heading" class="m-field-label">План взносов</h3>
        <span v-if="draft?.length" class="m-muted">Всего <MobileMoney :value="planned" precise /></span>
      </div>
      <p v-if="!draft && goal?.planned" class="m-muted">Прежний план — <MobileMoney :value="goal.planned" precise /> в месяц. Добавь дату, чтобы перейти на план по датам.</p>
      <ul v-if="draft?.length" class="m-list m-goal-schedule">
        <li v-for="({ entry, paid, canDeposit, state }, index) in installments" :key="entry.id" class="m-goal-schedule-row">
          <button
            class="m-goal-schedule-mark"
            type="button"
            :disabled="!canDeposit || busy"
            :aria-label="state === 'done' ? `Взнос ${index + 1} отложен` : `Отложить взнос ${index + 1}`"
            @click="selectedEntry = entry.id"
          >
            <span class="m-goal-schedule-circle" :data-state="state">
              <MobileIcon v-if="state !== 'pending'" :name="state === 'done' ? 'check' : 'minus'" :size="14" />
            </span>
          </button>
          <label class="m-field">
            <span class="m-field-label">Дата</span>
            <span class="m-input m-input--button m-input--date">
              <MobileIcon name="calendar" :size="16" /><span>{{ entry.date ? shortDate(entry.date) : 'Выбрать дату' }}</span>
              <input v-model="entry.date" class="m-date-input" type="date" :aria-label="`Дата взноса ${index + 1}`" :disabled="busy || goal?.closed" @click="openPicker">
            </span>
          </label>
          <label class="m-field">
            <span class="m-field-label">Сумма, ₽</span>
            <input v-model="entry.amount" class="m-input" inputmode="decimal" placeholder="0" :aria-label="`Сумма взноса ${index + 1}, ₽`" :disabled="busy || goal?.closed">
          </label>
          <button v-if="!goal?.closed" class="m-icon-btn" type="button" :aria-label="`Удалить взнос ${index + 1}`" :disabled="busy" @click="draft.splice(index, 1)">
            <MobileIcon name="trash" :size="18" />
          </button>
          <span v-if="state === 'part'" class="m-muted m-goal-schedule-paid">Отложено <MobileMoney :value="paid" precise /></span>
        </li>
      </ul>
      <button v-if="!goal?.closed" class="m-add-row" type="button" :disabled="busy" @click="addEntry">
        <MobileIcon name="plus" :size="20" />Добавить взнос
      </button>
    </section>

    <div v-if="goal" class="m-sheet-links">
      <button v-if="goal.closed" class="m-text-btn" type="button" :disabled="busy" @click="act('reopen')">
        <MobileIcon name="refresh" :size="20" />Снова открыть цель
      </button>
      <button v-else class="m-text-btn" type="button" :disabled="busy" @click="act('close')">
        <MobileIcon name="archive" :size="20" />{{ confirming === 'close' ? 'Нажмите ещё раз, чтобы закрыть цель' : 'Закрыть цель' }}
      </button>
      <button class="m-text-btn m-text-btn--danger" type="button" :disabled="busy" @click="act('delete')">
        <MobileIcon name="trash" :size="20" />{{ confirming === 'delete' ? 'Нажмите ещё раз, чтобы удалить' : 'Удалить цель' }}
      </button>
    </div>

    <template #footer>
      <button class="m-btn m-btn--primary" type="button" :disabled="!canSave" @click="save">Сохранить</button>
    </template>
  </MobileSheet>
</template>
