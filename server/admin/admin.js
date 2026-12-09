const byId = id => document.getElementById(id);
const dialog = byId('account-dialog');
const form = byId('edit');
const fields = form.elements;
const statuses = { active: '启用', disabled: '停用', deleted: '已删除' };
const actions = {
  create: '新增账户', profile: '修改备注', password: '重置密码', balance: '调整余额',
  disable: '停用账户', delete: '删除账户', enable: '恢复账户',
};
const help = {
  create: '新账户有 200 枚代币。',
  password: '保存后，玩家的在线连接和自动登录将失效。',
  balance: '正数增加账户余额，负数扣减。',
  disable: '玩家会退出游戏。可以随时恢复登录。',
  delete: '玩家会退出游戏。账号将移到已删除列表，账目和记录会保留。',
  enable: '玩家可以重新输入密码登录。',
};
let accounts = [];
let selected;
let saving = false;
const number = new Intl.NumberFormat('zh-CN');
const time = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium' });
const reportTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Shanghai' });
const percentage = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' });
const signedNumber = new Intl.NumberFormat('zh-CN', { signDisplay: 'exceptZero' });
let analysisRequest = 0;

async function request(input) {
  const headers = { 'X-Arcade-Admin': '1' };
  const options = { headers };
  if (input) {
    headers['Content-Type'] = 'application/json';
    options.method = 'POST';
    options.body = JSON.stringify(input);
  }
  const response = await fetch('api/accounts', options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function render() {
  const query = byId('search').value.trim().toLowerCase();
  const filter = byId('filter').value;
  const visible = accounts.filter(a =>
    (filter === 'current' ? a.status !== 'deleted' : a.status === filter) &&
    (a.name.includes(query) || a.label.toLowerCase().includes(query)));
  const rows = visible.map(account => {
    const row = document.createElement('tr');
    const name = row.insertCell();
    const title = document.createElement('strong');
    title.textContent = account.name;
    name.append(title);
    if (account.label) {
      const label = document.createElement('span');
      label.className = 'account-label';
      label.textContent = account.label;
      name.append(label);
    }
    const status = row.insertCell();
    status.textContent = account.online ? '在线' : statuses[account.status];
    status.classList.toggle('available', Boolean(account.online));
    for (const value of [account.balance, account.carried, account.totalAssets]) {
      row.insertCell().textContent = number.format(value);
    }
    const multCell = row.insertCell();
    const mult = typeof account.oddsMultiplier === 'number' ? account.oddsMultiplier : 1;
    multCell.textContent = `${mult.toFixed(2)}×`;
    multCell.title = account.seatTray ? `含在座机台槽币 ${number.format(account.seatTray)} 枚` : '账户余额 + 随身代币';
    const button = document.createElement('button');
    button.textContent = '管理';
    button.setAttribute('aria-label', '管理 ' + account.name);
    button.addEventListener('click', () => open(account));
    row.insertCell().append(button);
    return row;
  });
  byId('rows').replaceChildren(...rows);
  byId('status').textContent = visible.length ? `共 ${visible.length} 个账户` : '没有符合条件的账户。';
}

function analysisRow(title, subtitle, values, net, margin) {
  const row = document.createElement('tr');
  const name = document.createElement('th');
  name.scope = 'row';
  name.textContent = title;
  if (subtitle) {
    const label = document.createElement('span');
    label.className = 'account-label';
    label.textContent = subtitle;
    name.append(label);
  }
  row.append(name);
  for (const value of values) {
    row.insertCell().textContent = typeof value === 'number' ? number.format(value) : value;
  }
  row.insertCell().textContent = signedNumber.format(net);
  row.insertCell().textContent = margin === null ? '—' : percentage.format(margin);
  row.dataset.net = net > 0 ? 'positive' : net < 0 ? 'negative' : 'even';
  return row;
}

async function refreshAnalysis() {
  const id = ++analysisRequest;
  const period = byId('analysis-period').value;
  byId('analysis-refresh').disabled = true;
  try {
    const res = await fetch('api/machine-analysis?period=' + period, { headers: { 'X-Arcade-Admin': '1' } });
    if (!res.ok) throw new Error('读取机台分析失败');
    const data = await res.json();
    if (id !== analysisRequest) return;
    byId('pusher-analysis').replaceChildren(...data.machines.map(machine => analysisRow(
      machine.id + ' 号机',
      machine.occupant ? '使用中 · ' + machine.occupant : machine.ready ? '空闲' : '未连接',
      [number.format(machine.input) + `（随身 ${number.format(machine.carried)}）`,
        `${number.format(machine.awarded)} / ${number.format(machine.wins)} 次`,
        machine.front, machine.collected, machine.side, machine.trayBalance],
      machine.net, machine.margin
    )));
    const entryLabel = { derby: '笔押注', drop: '次付费发球', lottery: '张已售', stack: '局' };
    byId('arcade-analysis').replaceChildren(...data.games.map(game => analysisRow(
      game.name,
      game.since ? '开始记录 ' + reportTime.format(game.since) : '暂无交易记录',
      [game.input, game.payout, `${number.format(game.entries)} ${entryLabel[game.id]}` +
        (game.id === 'lottery' ? ` · ${number.format(game.redeemed)} 张已兑奖` : '')],
      game.net, game.margin
    )));
    byId('analysis-status').textContent = '更新于 ' + reportTime.format(data.updatedAt) + '（北京时间）';
  } catch {
    if (id === analysisRequest) {
      byId('pusher-analysis').replaceChildren();
      byId('arcade-analysis').replaceChildren();
      byId('analysis-status').textContent = '读取失败，请确认后台 SSH 隧道仍在连接。';
    }
  } finally {
    if (id === analysisRequest) byId('analysis-refresh').disabled = false;
  }
}

async function refresh(message) {
  byId('refresh').disabled = true;
  try {
    const data = await request();
    accounts = data.accounts.sort((a, b) => a.name.localeCompare(b.name));
    byId('active-total').textContent = accounts.filter(account => account.status === 'active').length;
    byId('online-total').textContent = accounts.filter(account => account.online).length;
    byId('machine-total').textContent = data.machines.filter(machine => machine.ready).length;
    byId('seat-total').textContent = `${data.machines.filter(machine => machine.seated).length} / ${data.machines.length}`;
    render();
    if (message) byId('status').textContent = message;
  } catch (error) {
    byId('status').textContent = '读取失败。请确认 SSH 隧道仍在连接。';
  } finally {
    byId('refresh').disabled = false;
  }
}

function configure() {
  const action = selected ? fields.action.value : 'create';
  const shown = {
    name: !selected, password: action === 'create' || action === 'password',
    label: action === 'profile' || action === 'create', delta: action === 'balance',
    reason: action === 'balance', confirm: action === 'delete',
  };
  for (const [name, visible] of Object.entries(shown)) {
    byId(name + '-group').hidden = !visible;
    fields[name].disabled = !visible;
    fields[name].required = visible && name !== 'label';
  }
  byId('operation-help').textContent = help[action] ?? '';
  byId('submit').className = action === 'delete' ? 'danger' : 'primary';
  byId('submit').textContent = action === 'delete' ? '确认删除' : '保存';
  byId('form-status').textContent = '';
}

function open(account) {
  selected = account;
  form.reset();
  byId('dialog-title').textContent = account?.name ?? '新增账户';
  byId('action-group').hidden = !account;
  byId('activity').replaceChildren();
  byId('history').hidden = !account;
  byId('history').open = false;
  if (account) {
    const options = account.status === 'deleted' ? ['enable'] :
      ['profile', 'password', 'balance', account.status === 'active' ? 'disable' : 'enable', 'delete'];
    fields.action.replaceChildren(...options.map(action => new Option(actions[action], action)));
    fields.label.value = account.label;
    for (const event of account.activity) {
      const row = document.createElement('li');
      const amount = event.delta === undefined ? '' : ` · ${event.delta > 0 ? '+' : ''}${event.delta} · ${event.reason}`;
      row.textContent = time.format(event.at) + ' · ' + actions[event.action] + amount;
      byId('activity').append(row);
    }
    if (!account.activity.length) byId('activity').append(Object.assign(document.createElement('li'), { textContent: '暂无记录' }));
  }
  configure();
  dialog.showModal();
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (saving) return;
  const input = Object.fromEntries(new FormData(form));
  input.name = selected?.name ?? input.name;
  input.action = selected ? input.action : 'create';
  if (input.action === 'balance') input.delta = Number(input.delta);
  saving = true;
  byId('submit').disabled = true;
  try {
    await request(input);
    dialog.close();
    if (input.action === 'delete') byId('filter').value = 'current';
    if (input.action === 'enable' || input.action === 'create') byId('filter').value = 'current';
    await refresh(actions[input.action] + '成功。');
  } catch (error) {
    byId('form-status').textContent = error.message;
  } finally {
    saving = false;
    byId('submit').disabled = false;
  }
});

dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
dialog.addEventListener('close', () => { fields.password.value = ''; });
fields.action.addEventListener('change', configure);
byId('create').addEventListener('click', () => open());
byId('search').addEventListener('input', render);
byId('filter').addEventListener('change', render);
byId('refresh').addEventListener('click', () => refresh());
byId('analysis-period').addEventListener('change', refreshAnalysis);
byId('analysis-refresh').addEventListener('click', refreshAnalysis);
setInterval(() => {
  if (!document.hidden && !dialog.open && !byId('analysis-refresh').disabled) refreshAnalysis();
}, 15_000);
refresh();
refreshAnalysis();
