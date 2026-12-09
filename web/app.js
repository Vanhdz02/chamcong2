/* Chấm Công - bản web thuần (không cần npm). Dữ liệu lưu trong IndexedDB của trình duyệt. */
(function () {
  'use strict';

  /* ================= Tiện ích ================= */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  const pad = (n) => String(n).padStart(2, '0');
  const toDateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayStr = () => toDateStr(new Date());
  function shiftDate(s, days) {
    const [y, m, d] = s.split('-').map(Number);
    return toDateStr(new Date(y, m - 1, d + days));
  }
  function fmtDate(s) {
    if (!s) return '';
    const [y, m, d] = s.split('-');
    return `${d}/${m}/${y}`;
  }
  const WEEKDAYS = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
  function weekday(s) {
    const [y, m, d] = s.split('-').map(Number);
    return WEEKDAYS[new Date(y, m - 1, d).getDay()];
  }
  function fmtMoney(n) {
    const sign = n < 0 ? '-' : '';
    return sign + Math.abs(Math.round(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }
  function parseMoney(s) {
    const digits = String(s).replace(/\D/g, '');
    return digits ? Number(digits) : 0;
  }
  const STATUS_LABEL = { Full: 'Cả ngày', Half: 'Nửa ngày', Absent: 'Vắng' };
  const TX_LABEL = { Payment: 'Thanh toán', Advance: 'Tạm ứng' };

  function dayPay(e) {
    if (e.status === 'Full') return e.wageRateSnapshot;
    if (e.status === 'Half') return e.wageRateSnapshot / 2;
    return 0;
  }

  /* ================= IndexedDB ================= */
  const STORES = ['personnel', 'workdays', 'transactions'];
  let dbp = null;

  function openDb() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open('chamcong-web', 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        STORES.forEach((s) => d.createObjectStore(s, { keyPath: 'id' }));
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }
  function done(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  async function dbAll(store) {
    const d = await openDb();
    return new Promise((resolve, reject) => {
      const r = d.transaction(store).objectStore(store).getAll();
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  async function dbPut(store, obj) {
    const d = await openDb();
    const tx = d.transaction(store, 'readwrite');
    tx.objectStore(store).put(obj);
    await done(tx);
  }
  async function dbPutMany(store, objs) {
    const d = await openDb();
    const tx = d.transaction(store, 'readwrite');
    objs.forEach((o) => tx.objectStore(store).put(o));
    await done(tx);
  }
  async function dbDelete(store, id) {
    const d = await openDb();
    const tx = d.transaction(store, 'readwrite');
    tx.objectStore(store).delete(id);
    await done(tx);
  }
  async function dbReplaceAll(data) {
    const d = await openDb();
    const tx = d.transaction(STORES, 'readwrite');
    STORES.forEach((s) => {
      const os = tx.objectStore(s);
      os.clear();
      data[s].forEach((o) => os.put(o));
    });
    await done(tx);
  }

  /* ================= Trạng thái ================= */
  const state = {
    tab: 'today',
    personId: null,
    date: todayStr(),
    q: '',
    filter: 'all',
    gridDays: 30,
    gridEdit: false,
    gridToEnd: true,
  };
  let people = [];
  let workdays = [];
  let txs = [];

  async function reload() {
    [people, workdays, txs] = await Promise.all([dbAll('personnel'), dbAll('workdays'), dbAll('transactions')]);
  }

  function personData(id) {
    const w = workdays.filter((x) => x.personnelId === id);
    const t = txs.filter((x) => x.personnelId === id);
    const earned = w.reduce((s, e) => s + dayPay(e), 0);
    const paid = t.filter((x) => x.type === 'Payment').reduce((s, x) => s + x.amount, 0);
    const advanced = t.filter((x) => x.type === 'Advance').reduce((s, x) => s + x.amount, 0);
    return { w, t, earned, paid, advanced, balance: earned - paid - advanced };
  }
  const byName = (a, b) => a.name.localeCompare(b.name, 'vi');

  /* ================= Sao lưu ================= */
  const BACKUP_KEY = 'chamcong-web:lastBackup';
  function lastBackup() {
    const v = localStorage.getItem(BACKUP_KEY);
    return v ? Number(v) : null;
  }
  function markBackup() {
    localStorage.setItem(BACKUP_KEY, String(Date.now()));
  }
  async function exportData() {
    const data = { app: 'cham-cong', version: 1, exportedAt: new Date().toISOString(), personnel: people, workdays, transactions: txs };
    const json = JSON.stringify(data, null, 2);
    const fileName = `cham-cong-${todayStr().replace(/-/g, '')}.json`;
    const cap = window.Capacitor;
    if (cap && cap.isNativePlatform && cap.isNativePlatform()) {
      // Trong app Android: ghi file tạm rồi mở bảng chia sẻ (Zalo, Drive, email...).
      const { Filesystem, Share } = cap.Plugins;
      await Filesystem.writeFile({ path: fileName, data: json, directory: 'CACHE', encoding: 'utf8' });
      const { uri } = await Filesystem.getUri({ path: fileName, directory: 'CACHE' });
      await Share.share({ title: 'Sao lưu Chấm Công', url: uri, dialogTitle: 'Lưu hoặc gửi file sao lưu' });
    } else {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    }
    markBackup();
  }
  async function importData(file) {
    const parsed = JSON.parse(await file.text());
    if (
      !parsed ||
      parsed.app !== 'cham-cong' ||
      !Array.isArray(parsed.personnel) ||
      !Array.isArray(parsed.workdays) ||
      !Array.isArray(parsed.transactions)
    ) {
      throw new Error('File không đúng định dạng sao lưu của ứng dụng.');
    }
    await dbReplaceAll({ personnel: parsed.personnel, workdays: parsed.workdays, transactions: parsed.transactions });
    markBackup();
    await reload();
  }

  /* ================= Hộp thoại ================= */
  function confirmDialog(message, opts) {
    opts = opts || {};
    return new Promise((resolve) => {
      const root = $('#confirm-root');
      root.innerHTML = `
        <div class="overlay"><div class="dialog">
          <h3>${esc(opts.title || 'Xác nhận')}</h3>
          <div class="dialog-body">${message}</div>
          <div class="row-btns">
            <button class="btn" data-r="0">${esc(opts.cancelText || 'Không')}</button>
            <button class="btn ${opts.danger ? 'danger' : 'primary'}" data-r="1">${esc(opts.okText || 'Có')}</button>
          </div>
        </div></div>`;
      const finish = (v) => {
        root.innerHTML = '';
        resolve(v);
      };
      root.querySelectorAll('button[data-r]').forEach((b) => (b.onclick = () => finish(b.dataset.r === '1')));
      $('.overlay', root).onclick = (e) => {
        if (e.target.classList.contains('overlay')) finish(false);
      };
    });
  }

  function openModal(title, bodyHtml) {
    const root = $('#modal-root');
    root.innerHTML = `
      <div class="overlay"><div class="sheet">
        <div class="sheet-head"><h3>${esc(title)}</h3><button class="icon-btn" data-close aria-label="Đóng">✕</button></div>
        ${bodyHtml}
      </div></div>`;
    $('[data-close]', root).onclick = closeModal;
    $('.overlay', root).onclick = (e) => {
      if (e.target.classList.contains('overlay')) closeModal();
    };
    root.querySelectorAll('input.money').forEach((inp) => {
      inp.addEventListener('input', () => {
        const n = parseMoney(inp.value);
        inp.value = n ? fmtMoney(n) : '';
      });
    });
    const first = root.querySelector('[autofocus]');
    if (first) first.focus();
    return root;
  }
  function closeModal() {
    $('#modal-root').innerHTML = '';
  }

  /* ================= Form nhân công ================= */
  function personFormHtml(p, submitText) {
    return `
      <form id="person-form">
        <label class="field"><span>Họ tên *</span><input name="name" value="${esc(p.name)}" autofocus /></label>
        <label class="field"><span>Ngày sinh</span><input type="date" name="dob" value="${esc(p.dob)}" /></label>
        <label class="field"><span>Số điện thoại</span><input name="phone" inputmode="tel" value="${esc(p.phone)}" /></label>
        <label class="field"><span>Số CMND/CCCD</span><input name="idNumber" inputmode="numeric" value="${esc(p.idNumber)}" /></label>
        <label class="field"><span>Ngày bắt đầu làm</span><input type="date" name="startDate" value="${esc(p.startDate)}" /></label>
        <label class="field"><span>Lương ngày (VNĐ) *</span><input class="money" name="dailyWage" inputmode="numeric" placeholder="0" value="${p.dailyWage ? fmtMoney(p.dailyWage) : ''}" /></label>
        <button class="btn primary block" type="submit">${esc(submitText)}</button>
        <div class="muted small" id="form-err" style="color:var(--red)"></div>
      </form>`;
  }
  function readPersonForm(form) {
    const f = new FormData(form);
    return {
      name: String(f.get('name')).trim(),
      dob: String(f.get('dob')),
      phone: String(f.get('phone')).trim(),
      idNumber: String(f.get('idNumber')).trim(),
      startDate: String(f.get('startDate')),
      dailyWage: parseMoney(String(f.get('dailyWage'))),
    };
  }
  function openPersonForm(existing) {
    const p = existing || { name: '', dob: '', phone: '', idNumber: '', startDate: todayStr(), dailyWage: 0 };
    const root = openModal(existing ? 'Sửa thông tin' : 'Thêm nhân công', personFormHtml(p, 'Lưu') +
      (existing ? '<div class="muted small">Đổi lương ngày chỉ áp dụng cho các ngày chấm công mới, lịch sử giữ nguyên.</div>' : ''));
    $('#person-form', root).onsubmit = async (e) => {
      e.preventDefault();
      const d = readPersonForm(e.target);
      if (!d.name || d.dailyWage <= 0) {
        $('#form-err', root).textContent = 'Vui lòng nhập họ tên và lương ngày lớn hơn 0.';
        return;
      }
      if (existing) await dbPut('personnel', Object.assign({}, existing, d));
      else await dbPut('personnel', Object.assign({ id: uid(), status: 'Active' }, d));
      closeModal();
      await refresh();
    };
  }

  /* ================= Chấm công ================= */
  async function markDay(personId, status) {
    const p = people.find((x) => x.id === personId);
    if (!p) return;
    const existing = workdays.find((w) => w.personnelId === personId && w.date === state.date);
    if (existing && existing.status === status) return;
    if (existing) {
      const ok = await confirmDialog(
        `Ngày ${fmtDate(state.date)} của <b>${esc(p.name)}</b> đã được chấm là ${STATUS_LABEL[existing.status]}. Xác nhận đổi thành ${STATUS_LABEL[status]}?`,
      );
      if (!ok) return;
      await dbPut('workdays', Object.assign({}, existing, { status }));
    } else {
      await dbPut('workdays', { id: uid(), personnelId: personId, date: state.date, status, wageRateSnapshot: p.dailyWage });
    }
    await refresh();
  }

  /* ================= Rút tiền ================= */
  function openWithdraw(personId) {
    const p = people.find((x) => x.id === personId);
    const { balance } = personData(personId);
    const root = openModal(
      'Rút tiền',
      `<div class="muted">Số dư hiện tại: ${fmtMoney(balance)} đ</div>
       <label class="field"><span>Số tiền rút (VNĐ)</span><input class="money" id="w-amount" inputmode="numeric" placeholder="0" autofocus /></label>
       <button class="btn primary block" id="w-ok">Xác nhận rút</button>`,
    );
    $('#w-ok', root).onclick = async () => {
      const amount = parseMoney($('#w-amount', root).value);
      if (amount <= 0) return;
      const date = todayStr();
      const rows = [];
      if (amount <= balance) {
        rows.push({ id: uid(), personnelId: personId, date, type: 'Payment', amount });
      } else {
        const excess = amount - Math.max(balance, 0);
        const ok = await confirmDialog(
          `Số dư hiện tại của <b>${esc(p.name)}</b>: <b>${fmtMoney(balance)}</b>.<br>
           Bạn sẽ tạm ứng thêm <b>${fmtMoney(excess)}</b>.<br>
           Bạn có chắc muốn tạm ứng thêm ${fmtMoney(amount)} không?`,
          { title: 'Rút vượt số dư' },
        );
        if (!ok) {
          closeModal(); // hủy toàn bộ giao dịch
          return;
        }
        if (balance > 0) rows.push({ id: uid(), personnelId: personId, date, type: 'Payment', amount: balance });
        rows.push({ id: uid(), personnelId: personId, date, type: 'Advance', amount: excess });
      }
      await dbPutMany('transactions', rows);
      closeModal();
      await refresh();
    };
  }

  function openEditTx(txId) {
    const t = txs.find((x) => x.id === txId);
    const p = people.find((x) => x.id === t.personnelId);
    const root = openModal(
      'Sửa giao dịch',
      `<label class="field"><span>Ngày</span><input type="date" id="t-date" value="${esc(t.date)}" /></label>
       <label class="field"><span>Loại</span><select id="t-type">
         <option value="Payment"${t.type === 'Payment' ? ' selected' : ''}>Thanh toán</option>
         <option value="Advance"${t.type === 'Advance' ? ' selected' : ''}>Tạm ứng</option>
       </select></label>
       <label class="field"><span>Số tiền (VNĐ)</span><input class="money" id="t-amount" inputmode="numeric" value="${fmtMoney(t.amount)}" /></label>
       <button class="btn primary block" id="t-ok">Lưu</button>`,
    );
    $('#t-ok', root).onclick = async () => {
      const amount = parseMoney($('#t-amount', root).value);
      const date = $('#t-date', root).value;
      if (amount <= 0 || !date) return;
      const ok = await confirmDialog(`Thao tác này sẽ thay đổi số dư lương của <b>${esc(p.name)}</b>. Tiếp tục?`);
      if (!ok) return;
      await dbPut('transactions', Object.assign({}, t, { date, amount, type: $('#t-type', root).value }));
      closeModal();
      await refresh();
    };
  }

  async function deleteTx(txId) {
    const t = txs.find((x) => x.id === txId);
    const p = people.find((x) => x.id === t.personnelId);
    const ok = await confirmDialog(`Thao tác này sẽ thay đổi số dư lương của <b>${esc(p.name)}</b>. Tiếp tục?`, {
      danger: true, okText: 'Xóa', cancelText: 'Hủy',
    });
    if (!ok) return;
    await dbDelete('transactions', txId);
    await refresh();
  }

  function openEditDay(wId) {
    const w = workdays.find((x) => x.id === wId);
    const p = people.find((x) => x.id === w.personnelId);
    let sel = w.status;
    const root = openModal(
      `Sửa ngày công ${fmtDate(w.date)}`,
      `<div class="seg" id="d-seg">
         ${['Full', 'Half', 'Absent'].map((s) => `<button type="button" class="seg-btn ${s}${s === sel ? ' on' : ''}" data-s="${s}">${STATUS_LABEL[s]}</button>`).join('')}
       </div>
       <div class="muted small">Mức lương ngày đó giữ nguyên: ${fmtMoney(w.wageRateSnapshot)} đ</div>
       <button class="btn primary block" id="d-ok">Lưu</button>`,
    );
    root.querySelectorAll('#d-seg .seg-btn').forEach((b) => {
      b.onclick = () => {
        sel = b.dataset.s;
        root.querySelectorAll('#d-seg .seg-btn').forEach((x) => x.classList.toggle('on', x === b));
      };
    });
    $('#d-ok', root).onclick = async () => {
      if (sel !== w.status) {
        const ok = await confirmDialog(
          `Ngày ${fmtDate(w.date)} của <b>${esc(p.name)}</b> đã được chấm là ${STATUS_LABEL[w.status]}. Xác nhận đổi thành ${STATUS_LABEL[sel]}?`,
        );
        if (!ok) return;
        await dbPut('workdays', Object.assign({}, w, { status: sel }));
      }
      closeModal();
      await refresh();
    };
  }

  async function deleteDay(wId) {
    const w = workdays.find((x) => x.id === wId);
    const p = people.find((x) => x.id === w.personnelId);
    const ok = await confirmDialog(
      `Xóa ngày công ${fmtDate(w.date)} (${STATUS_LABEL[w.status]}) của <b>${esc(p.name)}</b>? Số dư lương sẽ thay đổi.`,
      { danger: true, okText: 'Xóa', cancelText: 'Hủy' },
    );
    if (!ok) return;
    await dbDelete('workdays', wId);
    await refresh();
  }

  async function toggleStatus(id) {
    const p = people.find((x) => x.id === id);
    if (p.status === 'Active') {
      const ok = await confirmDialog(
        `<b>${esc(p.name)}</b> sẽ không xuất hiện ở màn hình chấm công hằng ngày nữa, nhưng lịch sử vẫn được giữ nguyên.`,
        { title: 'Chuyển sang nghỉ việc', okText: 'Đồng ý', cancelText: 'Hủy' },
      );
      if (!ok) return;
      await dbPut('personnel', Object.assign({}, p, { status: 'Inactive' }));
    } else {
      await dbPut('personnel', Object.assign({}, p, { status: 'Active' }));
    }
    await refresh();
  }

  async function deletePerson(id) {
    const p = people.find((x) => x.id === id);
    const d = personData(id);
    if (d.w.length || d.t.length) return; // có lịch sử thì không cho xóa
    const ok = await confirmDialog(`Xóa vĩnh viễn <b>${esc(p.name)}</b>? Hành động này không thể hoàn tác.`, {
      title: 'Xóa nhân công', danger: true, okText: 'Xóa', cancelText: 'Hủy',
    });
    if (!ok) return;
    await dbDelete('personnel', id);
    state.personId = null;
    await refresh();
  }

  /* ================= Giao diện ================= */
  function bannerHtml() {
    const last = lastBackup();
    const days = last === null ? null : Math.floor((Date.now() - last) / 86400000);
    const text =
      last === null
        ? 'Chưa sao lưu lần nào. Vào tab Tổng quan để xuất dữ liệu.'
        : days === 0
          ? 'Lần sao lưu gần nhất: hôm nay'
          : `Lần sao lưu gần nhất: ${days} ngày trước`;
    const stale = last === null || days >= 7;
    return `<div class="banner${stale ? ' warn' : ''}">💾 ${text}</div>`;
  }

  function viewToday() {
    const active = people.filter((p) => p.status === 'Active').sort(byName);
    const entries = new Map(workdays.filter((w) => w.date === state.date).map((w) => [w.personnelId, w]));
    const isToday = state.date === todayStr();
    return `
      <h1>Chấm công</h1>
      <div class="datebar">
        <button class="icon-btn" data-action="date-prev" aria-label="Ngày trước">‹</button>
        <div class="datebar-mid">
          <input type="date" id="date-input" value="${state.date}" max="${todayStr()}" />
          <div class="muted">${weekday(state.date)}${isToday ? ' (hôm nay)' : ''}</div>
        </div>
        <button class="icon-btn" data-action="date-next" ${isToday ? 'disabled' : ''} aria-label="Ngày sau">›</button>
      </div>
      ${active.length ? `<div class="muted center">Đã chấm ${entries.size}/${active.length} người</div>` : ''}
      ${active.length === 0 ? '<div class="empty">Chưa có nhân công đang hoạt động. Vào tab Nhân viên để thêm.</div>' : ''}
      ${active
        .map((p) => {
          const cur = entries.get(p.id);
          return `
          <div class="card">
            <div class="card-title">
              <button class="link" data-action="open" data-id="${p.id}">${esc(p.name)}</button>
              ${cur ? `<span class="pill ${cur.status}">${STATUS_LABEL[cur.status]}</span>` : ''}
            </div>
            <div class="seg">
              ${['Full', 'Half', 'Absent']
                .map((s) => `<button class="seg-btn ${s}${cur && cur.status === s ? ' on' : ''}" data-action="mark" data-id="${p.id}" data-status="${s}">${STATUS_LABEL[s]}</button>`)
                .join('')}
            </div>
          </div>`;
        })
        .join('')}`;
  }

  function staffListHtml() {
    const q = state.q.trim().toLowerCase();
    const list = people
      .filter((p) => (state.filter === 'all' ? true : p.status === state.filter))
      .filter((p) => p.name.toLowerCase().includes(q))
      .sort(byName);
    if (!list.length) return `<div class="empty">${people.length ? 'Không tìm thấy.' : 'Chưa có nhân công nào.'}</div>`;
    return list
      .map((p) => {
        const bal = personData(p.id).balance;
        return `
        <button class="row-item" data-action="open" data-id="${p.id}">
          <div>
            <div class="name">${esc(p.name)}</div>
            ${p.status === 'Inactive' ? '<span class="pill Absent">Đã nghỉ</span>' : ''}
          </div>
          <div class="money${bal < 0 ? ' neg' : ''}">${fmtMoney(bal)}</div>
        </button>`;
      })
      .join('');
  }

  function viewStaff() {
    const chips = [['all', 'Tất cả'], ['Active', 'Đang làm'], ['Inactive', 'Đã nghỉ']];
    return `
      <h1>Nhân viên</h1>
      <input class="search" id="search" placeholder="🔍 Tìm theo tên..." value="${esc(state.q)}" />
      <div class="chips">
        ${chips.map(([k, l]) => `<button class="chip${state.filter === k ? ' on' : ''}" data-action="filter" data-f="${k}">${l}</button>`).join('')}
      </div>
      <div id="staff-list">${staffListHtml()}</div>
      <button class="fab" data-action="add-person">+ Thêm nhân công</button>`;
  }

  /* ---------- Bảng công theo ngày (tab Tổng quan) ---------- */
  const CELL_SYMBOL = { Full: '+', Half: '-', Absent: '0' };

  function gridHtml() {
    const today = todayStr();
    const days = [];
    for (let i = state.gridDays - 1; i >= 0; i--) days.push(shiftDate(today, -i));
    const from = days[0];
    const entryMap = new Map(workdays.map((w) => [w.personnelId + '|' + w.date, w]));
    const hasEntryInRange = new Set(workdays.filter((w) => w.date >= from).map((w) => w.personnelId));
    const rows = people.filter((p) => p.status === 'Active' || hasEntryInRange.has(p.id)).sort(byName);

    const head = days
      .map((d) => {
        const [, m, dd] = d.split('-');
        const wd = weekday(d).replace('Chủ nhật', 'CN').replace('Thứ ', 'T');
        const cls = (d === today ? ' today' : '') + (wd === 'CN' ? ' sun' : '');
        return `<th class="gcol${cls}"><div>${dd}/${m}</div><div class="wd">${wd}</div></th>`;
      })
      .join('');

    const body = rows
      .map((p) => {
        const cells = days
          .map((d) => {
            const e = entryMap.get(p.id + '|' + d);
            const sym = e ? CELL_SYMBOL[e.status] : '';
            const cls = 'gcell' + (e ? ' ' + e.status : ' none') + (d === today ? ' today' : '') + (state.gridEdit ? ' editable' : '');
            return state.gridEdit
              ? `<td class="${cls}" data-action="cell" data-id="${p.id}" data-date="${d}">${sym || '·'}</td>`
              : `<td class="${cls}">${sym}</td>`;
          })
          .join('');
        return `<tr><th class="gname">${esc(p.name)}</th>${cells}</tr>`;
      })
      .join('');

    return `
      <h1>Bảng chấm công</h1>
      <div class="grid-toolbar">
        <div class="chips" style="margin:0">
          ${[30, 60, 90].map((n) => `<button class="chip${state.gridDays === n ? ' on' : ''}" data-action="grid-days" data-n="${n}">${n} ngày</button>`).join('')}
        </div>
        <button class="btn ${state.gridEdit ? 'primary' : ''}" style="flex:none;padding:8px 14px" data-action="grid-edit">${state.gridEdit ? '✔ Xong' : '✏️ Sửa'}</button>
      </div>
      <div class="muted small" style="margin:6px 0">
        <b>+</b> cả ngày · <b>-</b> nửa ngày · <b>0</b> vắng${state.gridEdit ? ' · <b>·</b> chưa chấm. Chạm vào ô để sửa.' : ''}
      </div>
      ${rows.length === 0 ? '<div class="empty">Chưa có nhân công.</div>' : `
      <div class="grid-wrap"><table class="grid"><thead><tr><th class="gname">Nhân viên</th>${head}</tr></thead><tbody>${body}</tbody></table></div>`}`;
  }

  function openCellEditor(personId, date) {
    const p = people.find((x) => x.id === personId);
    const existing = workdays.find((w) => w.personnelId === personId && w.date === date);
    const root = openModal(
      `${p.name} · ${fmtDate(date)} (${weekday(date)})`,
      `<div class="muted small" style="margin-bottom:8px">${existing ? 'Hiện tại: ' + STATUS_LABEL[existing.status] : 'Chưa chấm công ngày này.'}</div>
       <div class="seg">
         ${['Full', 'Half', 'Absent'].map((s) => `<button class="seg-btn ${s}${existing && existing.status === s ? ' on' : ''}" data-s="${s}">${STATUS_LABEL[s]}</button>`).join('')}
       </div>
       ${existing ? '<button class="btn danger block" id="c-del">Bỏ chấm công ngày này</button>' : ''}`,
    );
    root.querySelectorAll('.seg-btn').forEach((b) => {
      b.onclick = async () => {
        const status = b.dataset.s;
        if (existing && existing.status === status) { closeModal(); return; }
        if (existing) {
          const ok = await confirmDialog(
            `Ngày ${fmtDate(date)} của <b>${esc(p.name)}</b> đã được chấm là ${STATUS_LABEL[existing.status]}. Xác nhận đổi thành ${STATUS_LABEL[status]}?`,
          );
          if (!ok) return;
          await dbPut('workdays', Object.assign({}, existing, { status }));
        } else {
          await dbPut('workdays', { id: uid(), personnelId: personId, date, status, wageRateSnapshot: p.dailyWage });
        }
        closeModal();
        await refresh();
      };
    });
    const del = $('#c-del', root);
    if (del) {
      del.onclick = async () => {
        const ok = await confirmDialog(
          `Bỏ chấm công ngày ${fmtDate(date)} của <b>${esc(p.name)}</b>? Số dư lương sẽ thay đổi.`,
          { danger: true, okText: 'Bỏ chấm', cancelText: 'Hủy' },
        );
        if (!ok) return;
        await dbDelete('workdays', existing.id);
        closeModal();
        await refresh();
      };
    }
  }

  function viewOverview() {
    const month = todayStr().slice(0, 7);
    const paid = txs.filter((t) => t.type === 'Payment' && t.date.startsWith(month)).reduce((s, t) => s + t.amount, 0);
    const debtors = people
      .map((p) => ({ p, bal: personData(p.id).balance }))
      .filter((x) => x.bal < 0)
      .sort((a, b) => a.bal - b.bal);
    const totalDebt = debtors.reduce((s, x) => s - x.bal, 0);
    const activeCount = people.filter((p) => p.status === 'Active').length;
    return `
      <h1>Tổng quan</h1>
      <div class="stat"><div class="muted">Đã thanh toán tháng ${month.slice(5)}/${month.slice(0, 4)}</div><div class="stat-val">${fmtMoney(paid)}</div></div>
      <div class="stat"><div class="muted">Tạm ứng tồn đọng</div><div class="stat-val neg">${fmtMoney(totalDebt)}</div></div>
      <div class="stat"><div class="muted">Nhân công đang hoạt động</div><div class="stat-val">${activeCount}</div></div>
      <h2>Đang nợ tạm ứng</h2>
      ${debtors.length === 0 ? '<div class="empty">Không ai đang nợ tạm ứng.</div>' : ''}
      ${debtors
        .map(({ p, bal }) => `<button class="row-item" data-action="open" data-id="${p.id}"><div class="name">${esc(p.name)}</div><div class="money neg">${fmtMoney(bal)}</div></button>`)
        .join('')}
      <h2>Sao lưu dữ liệu</h2>
      <div class="row-btns">
        <button class="btn primary" data-action="export">Xuất dữ liệu</button>
        <button class="btn" data-action="import">Nhập dữ liệu</button>
      </div>
      <div class="muted center" id="backup-msg"></div>`;
  }

  function viewDetail() {
    const p = people.find((x) => x.id === state.personId);
    if (!p) return '<div class="empty">Không tìm thấy nhân công.</div>';
    const d = personData(p.id);
    const wds = d.w.slice().sort((a, b) => b.date.localeCompare(a.date));
    const tls = d.t.slice().sort((a, b) => b.date.localeCompare(a.date));
    const hasHistory = wds.length > 0 || tls.length > 0;
    return `
      <div class="topbar">
        <button class="icon-btn" data-action="back" aria-label="Quay lại">‹</button>
        <h1>${esc(p.name)}</h1>
      </div>
      <div class="balance${d.balance < 0 ? ' neg' : ''}">
        <div class="muted">Số dư lương còn lại</div>
        <div class="balance-val">${fmtMoney(d.balance)} đ</div>
        <div class="muted small">Đã làm ${fmtMoney(d.earned)} · Đã trả ${fmtMoney(d.paid)} · Tạm ứng ${fmtMoney(d.advanced)}</div>
        ${d.balance < 0 ? '<div class="small">Đang nợ tạm ứng, sẽ tự bù khi có thêm ngày công.</div>' : ''}
      </div>
      <div class="row-btns">
        <button class="btn primary" data-action="withdraw" data-id="${p.id}">💵 Rút tiền</button>
        <button class="btn" data-action="edit-person" data-id="${p.id}">✏️ Sửa thông tin</button>
      </div>
      <div class="card info">
        <div>Trạng thái: <b>${p.status === 'Active' ? 'Đang làm' : 'Đã nghỉ'}</b></div>
        <div>Lương ngày: <b>${fmtMoney(p.dailyWage)} đ</b></div>
        <div>Ngày sinh: ${p.dob ? fmtDate(p.dob) : '-'}</div>
        <div>SĐT: ${esc(p.phone) || '-'}</div>
        <div>CMND/CCCD: ${esc(p.idNumber) || '-'}</div>
        <div>Ngày vào làm: ${p.startDate ? fmtDate(p.startDate) : '-'}</div>
      </div>
      <h2>Lịch sử chấm công</h2>
      ${wds.length === 0 ? '<div class="empty">Chưa có ngày công.</div>' : ''}
      ${wds
        .map((w) => `
        <div class="hist">
          <div><div>${fmtDate(w.date)}</div><span class="pill ${w.status}">${STATUS_LABEL[w.status]}</span></div>
          <div class="hist-right">
            <div class="money">${fmtMoney(dayPay(w))}</div>
            <div><button class="link" data-action="edit-day" data-id="${w.id}">Sửa</button><button class="link danger-text" data-action="del-day" data-id="${w.id}">Xóa</button></div>
          </div>
        </div>`)
        .join('')}
      <h2>Lịch sử giao dịch</h2>
      ${tls.length === 0 ? '<div class="empty">Chưa có giao dịch.</div>' : ''}
      ${tls
        .map((t) => `
        <div class="hist">
          <div><div>${fmtDate(t.date)}</div><span class="pill ${t.type}">${TX_LABEL[t.type]}</span></div>
          <div class="hist-right">
            <div class="money">${fmtMoney(t.amount)}</div>
            <div><button class="link" data-action="edit-tx" data-id="${t.id}">Sửa</button><button class="link danger-text" data-action="del-tx" data-id="${t.id}">Xóa</button></div>
          </div>
        </div>`)
        .join('')}
      <h2>Khác</h2>
      <div class="row-btns">
        <button class="btn" data-action="toggle-status" data-id="${p.id}">${p.status === 'Active' ? 'Chuyển sang nghỉ việc' : 'Kích hoạt lại'}</button>
        <button class="btn danger" data-action="del-person" data-id="${p.id}" ${hasHistory ? 'disabled' : ''}>Xóa nhân công</button>
      </div>
      ${hasHistory ? '<div class="muted small center">Nhân công đã có lịch sử nên không thể xóa, chỉ có thể chuyển sang nghỉ việc.</div>' : ''}`;
  }

  function render() {
    const content = $('#content');
    const scroll = content.scrollTop;
    const oldGrid = $('.grid-wrap');
    const gridLeft = oldGrid ? oldGrid.scrollLeft : null;
    let html;
    if (state.personId) html = viewDetail();
    else {
      html = bannerHtml() + (state.tab === 'today' ? viewToday() : state.tab === 'grid' ? gridHtml() : state.tab === 'staff' ? viewStaff() : viewOverview());
    }
    content.innerHTML = html;
    content.scrollTop = scroll;
    const newGrid = $('.grid-wrap');
    if (newGrid) {
      newGrid.scrollLeft = gridLeft !== null && !state.gridToEnd ? gridLeft : newGrid.scrollWidth;
      state.gridToEnd = false;
    }

    const tabs = [['today', '📅', 'Hôm nay'], ['grid', '🗓️', 'Bảng công'], ['staff', '👥', 'Nhân viên'], ['overview', '📊', 'Tổng quan']];
    $('#tabbar').innerHTML = tabs
      .map(([k, i, l]) => `<button class="tab${!state.personId && state.tab === k ? ' active' : ''}" data-action="tab" data-tab="${k}"><span class="tab-icon">${i}</span>${l}</button>`)
      .join('');
  }

  async function refresh() {
    await reload();
    render();
  }

  /* ================= Sự kiện ================= */
  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
    const id = el.dataset.id;
    switch (el.dataset.action) {
      case 'tab': state.tab = el.dataset.tab; state.personId = null; state.gridToEnd = true; render(); break;
      case 'grid-days': state.gridDays = Number(el.dataset.n); state.gridToEnd = true; render(); break;
      case 'grid-edit': state.gridEdit = !state.gridEdit; render(); break;
      case 'cell': openCellEditor(id, el.dataset.date); break;
      case 'open': state.personId = id; render(); $('#content').scrollTop = 0; break;
      case 'back': state.personId = null; render(); break;
      case 'date-prev': state.date = shiftDate(state.date, -1); render(); break;
      case 'date-next': state.date = shiftDate(state.date, 1); render(); break;
      case 'mark': await markDay(id, el.dataset.status); break;
      case 'filter': state.filter = el.dataset.f; render(); break;
      case 'add-person': openPersonForm(null); break;
      case 'edit-person': openPersonForm(people.find((p) => p.id === id)); break;
      case 'withdraw': openWithdraw(id); break;
      case 'edit-tx': openEditTx(id); break;
      case 'del-tx': await deleteTx(id); break;
      case 'edit-day': openEditDay(id); break;
      case 'del-day': await deleteDay(id); break;
      case 'toggle-status': await toggleStatus(id); break;
      case 'del-person': await deletePerson(id); break;
      case 'export': {
        let msg = 'Đã xuất file sao lưu.';
        try { await exportData(); } catch (err) { msg = 'Không xuất được: ' + (err && err.message ? err.message : err); }
        render();
        const m = $('#backup-msg');
        if (m) m.textContent = msg;
        break;
      }
      case 'import': $('#import-file').click(); break;
    }
  });

  document.addEventListener('input', (e) => {
    if (e.target.id === 'search') {
      state.q = e.target.value;
      $('#staff-list').innerHTML = staffListHtml();
    }
  });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'date-input' && e.target.value) {
      state.date = e.target.value;
      render();
    }
  });
  $('#import-file').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    const ok = await confirmDialog('Nhập dữ liệu sẽ XÓA toàn bộ dữ liệu hiện tại và thay bằng dữ liệu trong file. Tiếp tục?', {
      title: 'Nhập dữ liệu', danger: true, okText: 'Tiếp tục', cancelText: 'Hủy',
    });
    if (!ok) return;
    let msg;
    try {
      await importData(f);
      msg = 'Đã khôi phục dữ liệu thành công.';
    } catch (err) {
      msg = 'Lỗi: ' + (err && err.message ? err.message : err);
    }
    render();
    const m = $('#backup-msg');
    if (m) m.textContent = msg;
  });

  /* ================= Khởi động ================= */
  refresh().catch((err) => {
    $('#content').innerHTML = `<div class="empty">Không mở được cơ sở dữ liệu: ${esc(err && err.message)}</div>`;
  });
})();
