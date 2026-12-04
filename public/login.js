const form = document.getElementById('login-form');
const input = document.getElementById('password');
const username = document.getElementById('username');
const label = document.getElementById('password-label');
const button = document.getElementById('login-submit');
const errorBox = document.getElementById('login-error');
const cards = [...document.querySelectorAll('.account-card')];

let guest = false;

function selectAccount(card) {
  guest = card.dataset.guest === 'true';
  for (const item of cards) {
    const active = item === card;
    item.classList.toggle('is-active', active);
    item.setAttribute('aria-checked', active ? 'true' : 'false');
  }
  const account = card.dataset.account;
  username.value = account;
  form.classList.toggle('is-guest', guest);
  if (guest) {
    input.value = '';
    input.required = false;
    input.disabled = true;
    label.textContent = '人机身份无需密码';
    button.textContent = '以人机进入';
  } else {
    input.required = true;
    input.disabled = false;
    label.textContent = account === 'you' ? 'you 的密码' : '翔哥的密码';
    button.textContent = '进入';
    input.focus();
  }
  errorBox.textContent = '';
}

for (const card of cards) {
  card.addEventListener('click', () => selectAccount(card));
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const password = input.value.trim();
  if (!guest && !password) {
    errorBox.textContent = '请输入密码';
    input.focus();
    return;
  }
  button.disabled = true;
  button.textContent = '验证中…';
  errorBox.textContent = '';
  try {
    const response = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(guest
        ? { username: username.value }
        : { username: username.value, password }),
    });
    if (response.ok) {
      window.location.replace('/');
      return;
    }
    const data = await response.json().catch(() => ({}));
    errorBox.textContent = data.error || `登录失败（HTTP ${response.status}）`;
    form.classList.remove('shake');
    void form.offsetWidth;
    form.classList.add('shake');
    if (!guest) input.select();
  } catch (error) {
    errorBox.textContent = `无法连接服务：${error.message}`;
  } finally {
    button.disabled = false;
    button.textContent = guest ? '以人机进入' : '进入';
  }
});

selectAccount(cards[0]);
form.dataset.ready = '1';
