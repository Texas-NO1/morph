/**
 * 三类内置用户。密码使用固定值（可由环境变量覆盖），面向个人/小团队部署；
 * 人机是无需密码的访客身份，但仍然会签发一个签名会话，所有接口依旧受保护。
 */
export const ACCOUNT_DEFINITIONS = Object.freeze([
  {
    id: 'xiangge',
    name: '翔哥',
    aliases: ['xiangge', 'xiang', '翔哥', '翔'],
    avatar: '/assets/avatars/xiangge.jpg',
    passwordEnv: 'XIANG_PASSWORD',
    defaultPassword: 'xiang',
  },
  {
    id: 'you',
    name: 'you',
    aliases: ['you', 'You', 'YOU'],
    avatar: '/assets/avatars/you.jpg',
    passwordEnv: 'YOU_PASSWORD',
    defaultPassword: 'you',
  },
  {
    id: 'renji',
    name: '人机',
    aliases: ['renji', '人机', 'guest'],
    avatar: '/assets/avatars/renji.png',
    guest: true,
  },
]);

export function buildAccounts(env = process.env) {
  return ACCOUNT_DEFINITIONS.map((definition) => ({
    id: definition.id,
    name: definition.name,
    aliases: definition.aliases,
    avatar: definition.avatar,
    guest: Boolean(definition.guest),
    password: definition.guest
      ? null
      : String(env[definition.passwordEnv] || definition.defaultPassword),
  }));
}

export function publicAccount(account) {
  return {
    id: account.id,
    name: account.name,
    avatar: account.avatar,
    guest: Boolean(account.guest),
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
