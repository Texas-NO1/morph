const form = document.getElementById('login-form');
const input = document.getElementById('password');
const button = document.getElementById('login-submit');
const errorBox = document.getElementById('login-error');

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
      body: JSON.stringify({ password }),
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
