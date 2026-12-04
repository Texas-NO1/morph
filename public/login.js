const form = document.getElementById('login-form');
const input = document.getElementById('password');
const select = document.getElementById('account-select');
const avatar = document.getElementById('account-avatar');
const accountName = document.getElementById('account-name');
const accountHint = document.getElementById('account-hint');
const label = document.getElementById('password-label');
const button = document.getElementById('login-submit');
const errorBox = document.getElementById('login-error');

const ACCOUNTS = {
  renji: {
    name: '人机',
    hint: '默认身份',
    avatar: '/assets/avatars/renji.png',
    placeholder: '输入人机密码',
  },
  xiangge: {
    name: '翔哥',
    hint: '管理员',
    avatar: '/assets/avatars/xiangge.jpg',
    placeholder: '输入翔哥密码',
  },
  you: {
    name: 'you',
    hint: '管理员',
    avatar: '/assets/avatars/you.jpg',
    placeholder: '输入 you 的密码',
  },
};

function syncAccount() {
  const account = ACCOUNTS[select.value] || ACCOUNTS.renji;
  avatar.src = account.avatar;
  avatar.alt = account.name;
  accountName.textContent = account.name;
  accountHint.textContent = account.hint;
  label.textContent = `${account.name}的密码`;
  input.placeholder = account.placeholder;
  input.value = '';
  errorBox.textContent = '';
  form.classList.remove('shake');
  input.focus();
}

select.addEventListener('change', syncAccount);

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const password = input.value.trim();
  if (!password) {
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
      body: JSON.stringify({ username: select.value, password }),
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
    input.select();
  } catch (error) {
    errorBox.textContent = `无法连接服务：${error.message}`;
  } finally {
    button.disabled = false;
    button.textContent = '进入';
  }
});

syncAccount();
form.dataset.ready = '1';
