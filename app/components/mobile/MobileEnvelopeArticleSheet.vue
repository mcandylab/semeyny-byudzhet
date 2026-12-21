<script setup>
const props = defineProps({ data: { type: Object, required: true } });
const emit = defineEmits(["close", "open"]);
const budget = useFamilyBudget();
const article = computed(() => budget.envelopeById[props.data.id]);
const parent = computed(() => budget.envelopeGroups.find(group => group.members.includes(props.data.id)));
const free = Boolean(props.data.free);
const standalone = Boolean(props.data.standalone);
const plan = computed(() => budget.reserves[props.data.id]);
const amount = computed(() => free ? plan.value?.free : article.value?.amount);
const actions = [
  { type: "purchase", label: "Потратить", icon: "minus" },
  { type: "deposit", label: "Пополнить", icon: "plus" },
  { type: "transfer", label: "Перевести", icon: "transfer" }
];
function operation(type, purposeDeposit) {
  emit("open", "operation", { type, envelope: article.value.id, article: !standalone, standalone, free, purposeDeposit });
}
</script>

<template>
  <MobileSheet :title="free ? 'Свободный остаток' : article?.name || 'Статья'" :eyebrow="free ? article?.name : standalone ? 'Конверт' : parent?.name" @close="emit('close')">
    <template v-if="article && !article.archived && (!free || plan)">
      <div class="m-article-balance"><span>{{ free || standalone ? 'Доступно' : 'В статье' }}</span><MobileMoney :value="amount" /></div>
      <div class="m-overview-actions m-article-actions" role="group" :aria-label="free || standalone ? 'Действия со свободным остатком' : 'Действия со статьёй'">
        <button v-for="action in actions" :key="action.type" class="m-overview-action" type="button"
          :disabled="action.type === 'transfer' && (budget.envelopes.length < 2 || !(plan?.free ?? article.unassigned))
            || action.type === 'purchase' && !amount"
          @click="operation(action.type)">
          <span><MobileIcon :name="action.icon" :size="18" /></span>{{ action.label }}
        </button>
      </div>
      <div v-if="!free && article.purposes.length" class="m-field">
        <span class="m-field-label">На что отложено</span>
        <button v-for="purpose in article.purposes" :key="purpose.id" type="button" class="m-envelope-purpose"
          @click="operation('purchase', purpose.id)">
          <span>{{ purpose.name }}</span><MobileMoney :value="purpose.amount" /><MobileIcon name="chevron-right" :size="16" />
        </button>
      </div>
      <p v-if="plan?.shortage" class="m-hint m-hint--warn">На назначения не хватает <MobileMoney :value="plan.shortage" /></p>
      <button type="button" class="m-text-btn" @click="emit('open', 'envelope', { ...article, free, groupId: parent?.id })">
        <MobileIcon name="edit" :size="18" />{{ free ? 'Редактировать остаток' : standalone ? 'Редактировать конверт' : 'Редактировать статью' }}
      </button>
      <button v-if="plan" type="button" class="m-text-btn" @click="emit('open', 'envelope-reserves', { id: article.id })">
        <MobileIcon name="grid" :size="18" />Изменить назначения
      </button>
    </template>
    <p v-else class="m-muted">Статья больше недоступна.</p>
  </MobileSheet>
</template>
