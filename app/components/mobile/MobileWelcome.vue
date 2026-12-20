<script setup>
const budget = useFamilyBudget();

const mode = ref("login");
const heading = ref(null);
const busy = ref(false);
const error = ref("");
const form = reactive({ username: "", password: "", code: "", name: "", repeat: "" });

const joining = computed(() => mode.value === "join");
const canSubmit = computed(() => {
  if (!form.username.trim() || !form.password) return false;
  return !joining.value || (form.code.replace(/[^a-z0-9]/gi, "").length === 8 && form.password.length >= 8 && form.repeat === form.password);
});
const hint = computed(() => {
  if (!joining.value) return "";
  if (form.password && form.password.length < 8) return "Пароль — не короче 8 символов";
  if (form.repeat && form.repeat !== form.password) return "Пароли не совпадают";
  return "";
});

async function switchMode() {
  mode.value = joining.value ? "login" : "join";
  error.value = "";
  await nextTick();
  heading.value?.focus();
}

async function submit() {
  if (!canSubmit.value || busy.value) return;
  busy.value = true;
  error.value = joining.value
    ? await budget.join({ code: form.code, name: form.name.trim(), username: form.username, password: form.password, passwordConfirm: form.repeat })
    : await budget.login(form.username, form.password);
  busy.value = false;
}
</script>

<template>
  <div class="m-welcome">
    <MobileThemeToggle class="m-welcome-theme" />

    <div class="m-welcome-content">
      <h1 ref="heading" class="m-welcome-title" tabindex="-1">
        {{ joining ? 'Вход по приглашению' : 'Семейный бюджет' }}
      </h1>
      <p v-if="joining" class="m-welcome-hint">Одноразовый код можно получить у владельца бюджета.</p>

      <form class="m-login" @submit.prevent="submit">
        <template v-if="joining">
          <label class="m-field">
            <span class="m-field-label">Код приглашения</span>
            <input v-model="form.code" class="m-input m-input--code" placeholder="XXXX-XXXX" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false">
          </label>
          <label class="m-field">
            <span class="m-field-label">Имя</span>
            <input v-model="form.name" class="m-input" autocomplete="given-name">
          </label>
        </template>
        <label class="m-field">
          <span class="m-field-label">Логин</span>
          <input v-model="form.username" class="m-input" autocomplete="username" autocapitalize="none" spellcheck="false">
        </label>
        <label class="m-field">
          <span class="m-field-label">Пароль</span>
          <input v-model="form.password" class="m-input" type="password" :autocomplete="joining ? 'new-password' : 'current-password'">
        </label>
        <label v-if="joining" class="m-field">
          <span class="m-field-label">Пароль ещё раз</span>
          <input v-model="form.repeat" class="m-input" type="password" autocomplete="new-password">
        </label>

        <p v-if="error || hint" class="m-login-error" :class="{ 'm-login-error--hint': !error }" role="alert">{{ error || hint }}</p>
        <button class="m-btn m-btn--primary m-login-submit" type="submit" :disabled="!canSubmit || busy">
          {{ busy ? 'Подождите…' : joining ? 'Присоединиться к семье' : 'Войти' }}
        </button>
      </form>

      <button class="m-text-btn m-welcome-mode" type="button" :disabled="busy" @click="switchMode">
        {{ joining ? 'Назад ко входу' : 'Войти по приглашению' }}
      </button>
    </div>
  </div>
</template>
