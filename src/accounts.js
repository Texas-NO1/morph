/**
 * 三类内置用户。密码使用固定值（可由环境变量覆盖），面向个人/小团队部署。
 * 所有身份都必须校验密码；“人机”只是默认身份，不是绕过鉴权的访客。
 */
export const ACCOUNT_DEFINITIONS = Object.freeze([
  {
    id: 'xiangge',
    name: '翔哥',
    aliases: ['xiangge', 'xiang', '翔哥', '翔'],
    avatar: '/assets/avatars/xiangge.jpg',
    passwordEnv: 'XIANG_PASSWORD',
    defaultPassword: 'xiang',
    admin: true,
  },
  {
    id: 'you',
    name: 'you',
    aliases: ['you', 'You', 'YOU'],
    avatar: '/assets/avatars/you.jpg',
    passwordEnv: 'YOU_PASSWORD',
    defaultPassword: 'you',
    admin: true,
  },
  {
    id: 'renji',
    name: '人机',
    aliases: ['renji', '人机', 'guest'],
    avatar: '/assets/avatars/renji.png',
    passwordEnv: 'RENJI_PASSWORD',
    defaultPassword: '123456',
    admin: false,
  },
]);

export function buildAccounts(env = process.env) {
  return ACCOUNT_DEFINITIONS.map((definition) => ({
    id: definition.id,
    name: definition.name,
    aliases: definition.aliases,
    avatar: definition.avatar,
    admin: Boolean(definition.admin),
    password: String(env[definition.passwordEnv] || definition.defaultPassword),
  }));
}

export function publicAccount(account) {
  return {
    id: account.id,
    name: account.name,
    avatar: account.avatar,
    admin: Boolean(account.admin),
  };
}

export function findAccount(accounts, identifier) {
  if (typeof identifier !== 'string') return null;
  const needle = identifier.trim().toLowerCase();
  if (!needle) return null;
  return accounts.find((account) => (
    account.id.toLowerCase() === needle ||
    account.name.toLowerCase() === needle ||
    account.aliases.some((alias) => alias.toLowerCase() === needle)
  )) || null;
}
