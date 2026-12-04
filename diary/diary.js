import { supabase } from '../supabase-client.js';

const ROLE_LABELS = {
    admin: 'Администрация',
    teacher: 'Учитель',
    homeroom_teacher: 'Классный руководитель'
};

function humanLoginError(error) {
    const code = error && (error.code || error.message || '');
    const text = String(code).toLowerCase();
    if (text.includes('invalid') || text.includes('credentials') || text.includes('email')) {
        return 'Неверный email или пароль';
    }
    return 'Не удалось войти. Проверьте данные и повторите.';
}

async function sessionUser() {
    const { data } = await supabase.auth.getSession();
    return data.session ? data.session.user : null;
}

async function loadProfile(user) {
    const { data, error } = await supabase
        .from('profiles')
        .select('full_name, role')
        .eq('id', user.id)
        .maybeSingle();
    if (error) throw error;
    return data;
}

async function setupLogin() {
    const form = document.getElementById('loginForm');
    if (!form) return false;
    if (await sessionUser()) {
        location.replace('index.html');
        return true;
    }
    const errorEl = document.getElementById('loginError');
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (errorEl) errorEl.textContent = '';
        const email = document.getElementById('email').value.trim();
        const password = document.getElementById('password').value;
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) {
            if (errorEl) errorEl.textContent = humanLoginError(error);
            return;
        }
        location.replace('index.html');
    });
    return true;
}

async function requireUser() {
    const user = await sessionUser();
    if (!user) {
        location.replace('login.html');
        return null;
    }
    return user;
}

function fillHeader(user, profile) {
    const nameEl = document.getElementById('userName');
    const roleEl = document.getElementById('userRole');
    if (nameEl) nameEl.textContent = (profile && profile.full_name) || user.email || '';
    if (roleEl) roleEl.textContent = ROLE_LABELS[profile && profile.role] || '';
}

async function setupHome() {
    if (document.body.dataset.page !== 'home') return;
    const user = await requireUser();
    if (!user) return;
    let profile = null;
    try {
        profile = await loadProfile(user);
    } catch (error) {
        const roleEl = document.getElementById('userRole');
        if (roleEl) roleEl.textContent = 'Профиль не загрузился';
    }
    fillHeader(user, profile);
    if (profile && profile.role === 'admin') {
        const adminCard = document.getElementById('adminCard');
        const welcomeAdmin = document.getElementById('welcomeAdmin');
        if (adminCard) adminCard.hidden = false;
        if (welcomeAdmin) welcomeAdmin.hidden = false;
    }
    bindLogout();
    setupTeacherDocuments(user);
    setupPersonal(user);
}

async function setupAdmin() {
    if (document.body.dataset.page !== 'admin') return;
    const user = await requireUser();
    if (!user) return;
    let profile = null;
    try {
        profile = await loadProfile(user);
    } catch (error) {
        location.replace('index.html');
        return;
    }
    if (!profile || profile.role !== 'admin') {
        location.replace('index.html');
        return;
    }
    fillHeader(user, profile);
    bindLogout();
    setupDocumentUpload(user);
}

const ALLOWED_EXT = ['pdf', 'docx', 'xlsx', 'pptx', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'];

function transliterate(str) {
    const map = {
        'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'yo','ж':'zh','з':'z','и':'i','й':'y',
        'к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f',
        'х':'kh','ц':'ts','ч':'ch','ш':'sh','щ':'shch','ъ':'','ы':'y','ь':'','э':'e','ю':'yu','я':'ya',
        'А':'A','Б':'B','В':'V','Г':'G','Д':'D','Е':'E','Ё':'Yo','Ж':'Zh','З':'Z','И':'I','Й':'Y',
        'К':'K','Л':'L','М':'M','Н':'N','О':'O','П':'P','Р':'R','С':'S','Т':'T','У':'U','Ф':'F',
        'Х':'Kh','Ц':'Ts','Ч':'Ch','Ш':'Sh','Щ':'Shch','Ъ':'','Ы':'Y','Ь':'','Э':'E','Ю':'Yu','Я':'Ya'
    };
    return String(str).split('').map((c) => map[c] || c).join('');
}

function safeStorageName(filename) {
    const latin = transliterate(filename);
    const cleaned = latin.replace(/\s+/g, '_').replace(/[^a-zA-Z0-9._-]/g, '');
    return cleaned || 'file';
}

function fileExtension(name) {
    const parts = String(name).toLowerCase().split('.');
    return parts.length > 1 ? parts.pop() : '';
}

function humanUploadError(error) {
    const text = String((error && (error.message || error)) || '').toLowerCase();
    if (text.includes('payload') || text.includes('too large') || text.includes('size')) {
        return 'Файл слишком большой.';
    }
    if (text.includes('mime') || text.includes('type') || text.includes('формат')) {
        return 'Такой тип файла загрузить нельзя.';
    }
    if (text.includes('jwt') || text.includes('permission') || text.includes('policy') || text.includes('row-level')) {
        return 'Недостаточно прав для загрузки.';
    }
    return 'Не удалось сохранить документ. Попробуйте ещё раз.';
}

function uploadToDiary(path, file, onProgress) {
    return supabase.auth.getSession().then(({ data }) => {
        const token = data.session && data.session.access_token;
        if (!token) return Promise.reject(new Error('permission'));
        const url = window.SUPABASE_URL.replace(/\/$/, '') + '/storage/v1/object/diary/' + path.split('/').map(encodeURIComponent).join('/');
        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('POST', url);
            xhr.setRequestHeader('Authorization', 'Bearer ' + token);
            xhr.setRequestHeader('apikey', window.SUPABASE_ANON_KEY);
            xhr.setRequestHeader('x-upsert', 'false');
            xhr.upload.onprogress = (event) => {
                if (event.lengthComputable && onProgress) onProgress(event.loaded / event.total);
            };
            xhr.onload = () => {
                if (xhr.status >= 200 && xhr.status < 300) resolve();
                else reject(new Error(xhr.responseText || ('HTTP ' + xhr.status)));
            };
            xhr.onerror = () => reject(new Error('network'));
            xhr.send(file);
        });
    });
}

async function loadPeople() {
    const { data, error } = await supabase.from('profiles').select('id, full_name, role').order('full_name');
    if (error) throw error;
    return data || [];
}

function renderPeople(people) {
    const host = document.getElementById('peopleList');
    if (!host) return;
    host.innerHTML = '';
    people.forEach((person) => {
        const label = document.createElement('label');
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.value = person.id;
        box.dataset.role = person.role || '';
        label.appendChild(box);
        label.append(' ' + (person.full_name || 'Без имени') + ' — ' + (ROLE_LABELS[person.role] || person.role || ''));
        host.appendChild(label);
    });
}

function chosenRecipientIds() {
    const ids = new Set();
    const allTeachers = document.getElementById('allTeachers').checked;
    const allHomeroom = document.getElementById('allHomeroom').checked;
    document.querySelectorAll('#peopleList input').forEach((box) => {
        if (box.checked) ids.add(box.value);
        if (allTeachers && box.dataset.role === 'teacher') ids.add(box.value);
        if (allHomeroom && box.dataset.role === 'homeroom_teacher') ids.add(box.value);
    });
    return Array.from(ids);
}

function recipientState(doc, read) {
    if (read && read.confirmed_at) return 'Ознакомлен';
    if (doc.deadline && new Date(doc.deadline).getTime() < Date.now()) return 'Просрочено';
    if (read && (read.opened_at || (read.progress || 0) > 0)) return 'Читает';
    return 'Не открывал';
}

function renderDocCard(doc, counts) {
    const card = document.createElement('article');
    card.className = 'card';
    const title = document.createElement('h2');
    title.textContent = doc.title || 'Без названия';
    if (doc.kind === 'mandatory') {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = 'Обязательное';
        title.appendChild(badge);
    }
    const meta = document.createElement('p');
    meta.className = 'meta';
    const when = doc.created_at ? new Date(doc.created_at).toLocaleDateString('ru-RU') : '';
    meta.textContent = [when, doc.category || '', 'получателей: ' + (counts[doc.id] || 0)].filter(Boolean).join(' · ');
    const actions = document.createElement('p');
    const statusBtn = document.createElement('button');
    statusBtn.type = 'button';
    statusBtn.textContent = 'Статус ознакомления';
    const archiveBtn = document.createElement('button');
    archiveBtn.type = 'button';
    archiveBtn.textContent = doc.status === 'archived' ? 'В архиве' : 'Архивировать';
    archiveBtn.disabled = doc.status === 'archived';
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.textContent = 'Удалить';
    actions.append(statusBtn, ' ', archiveBtn, ' ', deleteBtn);
    const panel = document.createElement('div');
    panel.hidden = true;
    statusBtn.addEventListener('click', () => toggleAckStatus(doc, panel));
    archiveBtn.addEventListener('click', () => archiveDocument(doc));
    deleteBtn.addEventListener('click', () => deleteDocument(doc));
    card.append(title, meta, actions, panel);
    return card;
}

async function ackRows(doc) {
    const { data: assignments, error } = await supabase
        .from('document_assignments')
        .select('user_id, profiles(full_name)')
        .eq('document_id', doc.id);
    if (error) throw error;
    const { data: reads, error: readError } = await supabase
        .from('document_reads')
        .select('user_id, progress, opened_at, confirmed_at')
        .eq('document_id', doc.id);
    if (readError) throw readError;
    const byUser = {};
    (reads || []).forEach((row) => { byUser[row.user_id] = row; });
    return (assignments || []).map((row) => {
        const read = byUser[row.user_id] || null;
        const profile = row.profiles || {};
        return {
            name: profile.full_name || 'Без имени',
            progress: read && read.progress != null ? read.progress : 0,
            opened_at: read && read.opened_at,
            confirmed_at: read && read.confirmed_at,
            status: recipientState(doc, read)
        };
    });
}

async function toggleAckStatus(doc, panel) {
    if (!panel.hidden) {
        panel.hidden = true;
        return;
    }
    panel.hidden = false;
    panel.textContent = 'Загрузка…';
    try {
        const rows = await ackRows(doc);
        const done = rows.filter((row) => row.status === 'Ознакомлен').length;
        panel.innerHTML = '';
        const summary = document.createElement('p');
        summary.textContent = 'Ознакомлено ' + done + ' из ' + rows.length;
        const table = document.createElement('table');
        table.innerHTML = '<thead><tr><th>ФИО</th><th>Прогресс %</th><th>Открыт</th><th>Подтверждено</th><th>Статус</th></tr></thead>';
        const body = document.createElement('tbody');
        rows.forEach((row) => {
            const tr = document.createElement('tr');
            if (row.status === 'Ознакомлен') tr.className = 'row-done';
            if (row.status === 'Просрочено') tr.className = 'row-late';
            [row.name, String(row.progress), row.opened_at ? formatWhen(row.opened_at) : '—', row.confirmed_at ? formatWhen(row.confirmed_at) : '—', row.status]
                .forEach((text) => {
                    const td = document.createElement('td');
                    td.textContent = text;
                    tr.appendChild(td);
                });
            body.appendChild(tr);
        });
        table.appendChild(body);
        const excel = document.createElement('button');
        excel.type = 'button';
        excel.textContent = 'Скачать в Excel';
        excel.addEventListener('click', () => downloadAckExcel(doc, rows));
        panel.append(summary, table, excel);
    } catch (error) {
        panel.textContent = 'Не удалось загрузить статус.';
    }
}

async function downloadAckExcel(doc, rows) {
    const XLSX = await import('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm');
    const sheet = XLSX.utils.json_to_sheet(rows.map((row) => ({
        'ФИО': row.name,
        'Статус': row.status,
        'Прогресс': row.progress,
        'Открыт': row.opened_at ? formatWhen(row.opened_at) : '',
        'Подтверждено': row.confirmed_at ? formatWhen(row.confirmed_at) : ''
    })));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Ознакомление');
    const day = new Date().toLocaleDateString('ru-RU').replace(/\./g, '-');
    const safe = safeStorageName(doc.title || 'document');
    XLSX.writeFile(book, safe + '_' + day + '.xlsx');
}

async function archiveDocument(doc) {
    const { error } = await supabase.from('documents_meta').update({ status: 'archived' }).eq('id', doc.id);
    if (error) {
        alert('Не удалось архивировать документ.');
        return;
    }
    await renderDocuments();
}

async function deleteDocument(doc) {
    if (!confirm('Удалить документ «' + (doc.title || '') + '»? Файл и сведения об ознакомлении будут удалены.')) return;
    if (doc.storage_path) {
        const { error: storageError } = await supabase.storage.from('diary').remove([doc.storage_path]);
        if (storageError) {
            alert('Не удалось удалить файл.');
            return;
        }
    }
    const { error } = await supabase.from('documents_meta').delete().eq('id', doc.id);
    if (error) {
        alert('Файл удалён, но запись документа убрать не удалось.');
        return;
    }
    await renderDocuments();
}

async function renderDocuments() {
    const host = document.getElementById('docList');
    const archive = document.getElementById('archiveList');
    if (!host) return;
    const { data: docs, error } = await supabase
        .from('documents_meta')
        .select('id, title, category, kind, deadline, created_at, status, storage_path')
        .order('created_at', { ascending: false });
    if (error) throw error;
    const { data: assignments, error: assignError } = await supabase
        .from('document_assignments')
        .select('document_id');
    if (assignError) throw assignError;
    const counts = {};
    (assignments || []).forEach((row) => {
        counts[row.document_id] = (counts[row.document_id] || 0) + 1;
    });
    host.innerHTML = '';
    if (archive) archive.innerHTML = '';
    const active = (docs || []).filter((doc) => doc.status !== 'archived');
    const archived = (docs || []).filter((doc) => doc.status === 'archived');
    if (!active.length) host.innerHTML = '<p class="meta">Документов пока нет.</p>';
    active.forEach((doc) => host.appendChild(renderDocCard(doc, counts)));
    if (archive) {
        if (!archived.length) archive.innerHTML = '<p class="meta">Архив пуст.</p>';
        archived.forEach((doc) => archive.appendChild(renderDocCard(doc, counts)));
    }
}

const ROLE_OPTIONS = [
    ['admin', 'Администрация'],
    ['teacher', 'Учитель'],
    ['homeroom_teacher', 'Классный руководитель']
];

async function renderUsers() {
    const host = document.getElementById('userTable');
    if (!host) return;
    const { data, error } = await supabase.from('profiles').select('id, full_name, role, subject').order('full_name');
    if (error) throw error;
    const table = document.createElement('table');
    table.innerHTML = '<thead><tr><th>ФИО</th><th>Роль</th><th>Предмет</th></tr></thead>';
    const body = document.createElement('tbody');
    (data || []).forEach((person) => {
        const tr = document.createElement('tr');
        const name = document.createElement('td');
        name.textContent = person.full_name || 'Без имени';
        const roleCell = document.createElement('td');
        const select = document.createElement('select');
        ROLE_OPTIONS.forEach(([value, label]) => {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = label;
            if (person.role === value) option.selected = true;
            select.appendChild(option);
        });
        select.addEventListener('change', async () => {
            const { error: updateError } = await supabase.from('profiles').update({ role: select.value }).eq('id', person.id);
            if (updateError) {
                alert('Не удалось сменить роль.');
                select.value = person.role;
            } else {
                person.role = select.value;
            }
        });
        roleCell.appendChild(select);
        const subject = document.createElement('td');
        subject.textContent = person.subject || '—';
        tr.append(name, roleCell, subject);
        body.appendChild(tr);
    });
    table.appendChild(body);
    host.innerHTML = '';
    host.appendChild(table);
}

function setupInviteHint() {
    const modal = document.getElementById('inviteModal');
    const open = document.getElementById('inviteBtn');
    const close = document.getElementById('inviteClose');
    if (!modal || !open) return;
    open.addEventListener('click', () => { modal.hidden = false; });
    if (close) close.addEventListener('click', () => { modal.hidden = true; });
}

function setupDocumentUpload(user) {
    const form = document.getElementById('uploadForm');
    if (!form) return;
    const errorEl = document.getElementById('uploadError');
    const progress = document.getElementById('uploadProgress');
    const bar = document.getElementById('uploadProgressBar');
    const deadlineRow = document.getElementById('deadlineRow');
    form.addEventListener('change', (event) => {
        if (event.target.name === 'kind') {
            deadlineRow.hidden = event.target.value !== 'mandatory';
        }
    });
    loadPeople().then(renderPeople).catch(() => {
        errorEl.textContent = 'Не удалось загрузить список сотрудников.';
    });
    renderDocuments().catch(() => {
        document.getElementById('docList').textContent = 'Не удалось загрузить список документов.';
    });
    renderUsers().catch(() => {
        const host = document.getElementById('userTable');
        if (host) host.textContent = 'Не удалось загрузить пользователей.';
    });
    setupInviteHint();
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        errorEl.textContent = '';
        const title = document.getElementById('docTitle').value.trim();
        const file = document.getElementById('docFile').files[0];
        const kind = form.kind.value;
        if (!title) {
            errorEl.textContent = 'Укажите название документа.';
            return;
        }
        if (!file) {
            errorEl.textContent = 'Выберите файл.';
            return;
        }
        if (!ALLOWED_EXT.includes(fileExtension(file.name))) {
            errorEl.textContent = 'Нужен файл PDF, DOCX, XLSX, PPTX или изображение.';
            return;
        }
        const recipients = chosenRecipientIds();
        if (!recipients.length) {
            errorEl.textContent = 'Выберите хотя бы одного получателя.';
            return;
        }
        const button = document.getElementById('uploadBtn');
        button.disabled = true;
        progress.hidden = false;
        bar.style.width = '0%';
        let createdId = null;
        try {
            const deadlineValue = document.getElementById('docDeadline').value;
            const { data: created, error: insertError } = await supabase
                .from('documents_meta')
                .insert({
                    title: title,
                    description: document.getElementById('docDescription').value.trim(),
                    category: document.getElementById('docCategory').value,
                    kind: kind,
                    deadline: kind === 'mandatory' && deadlineValue ? deadlineValue : null,
                    author_id: user.id,
                    status: 'active'
                })
                .select('id')
                .single();
            if (insertError) throw insertError;
            createdId = created.id;
            const storagePath = createdId + '/' + safeStorageName(file.name);
            try {
                await uploadToDiary(storagePath, file, (ratio) => {
                    bar.style.width = Math.round(ratio * 100) + '%';
                });
            } catch (uploadError) {
                await supabase.from('documents_meta').delete().eq('id', createdId);
                createdId = null;
                throw uploadError;
            }
            const { error: pathError } = await supabase
                .from('documents_meta')
                .update({ storage_path: storagePath })
                .eq('id', createdId);
            if (pathError) throw pathError;
            const rows = recipients.map((userId) => ({ document_id: createdId, user_id: userId }));
            const { error: assignError } = await supabase
                .from('document_assignments')
                .upsert(rows, { onConflict: 'document_id,user_id' });
            if (assignError) throw assignError;
            bar.style.width = '100%';
            form.reset();
            deadlineRow.hidden = true;
            document.querySelectorAll('#peopleList input').forEach((box) => { box.checked = false; });
            await renderDocuments();
        } catch (error) {
            errorEl.textContent = humanUploadError(error);
        } finally {
            button.disabled = false;
            setTimeout(() => { progress.hidden = true; }, 600);
        }
    });
}

function formatWhen(value) {
    if (!value) return '';
    return new Date(value).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
}

function readStatus(doc) {
    if (doc.confirmed_at) return 'Ознакомлено ' + formatWhen(doc.confirmed_at);
    if (doc.deadline && new Date(doc.deadline).getTime() < Date.now()) return 'Просрочено';
    if (!doc.opened_at && (doc.progress === null || doc.progress === undefined)) return 'Новое';
    return 'Читаю ' + (doc.progress || 0) + '%';
}

let viewerState = null;
let saveTimer = 0;
let pendingProgress = null;

async function loadMyDocuments(user) {
    const { data: assignments, error } = await supabase
        .from('document_assignments')
        .select('document_id, documents_meta(id, title, category, kind, deadline, created_at, storage_path, status)')
        .eq('user_id', user.id);
    if (error) throw error;
    const { data: reads, error: readError } = await supabase
        .from('document_reads')
        .select('document_id, progress, opened_at, confirmed_at')
        .eq('user_id', user.id);
    if (readError) throw readError;
    const byId = {};
    (reads || []).forEach((row) => { byId[row.document_id] = row; });
    const items = (assignments || []).map((row) => {
        const meta = row.documents_meta || {};
        const read = byId[meta.id] || {};
        return {
            id: meta.id,
            title: meta.title,
            category: meta.category,
            kind: meta.kind,
            deadline: meta.deadline,
            created_at: meta.created_at,
            storage_path: meta.storage_path,
            status: meta.status,
            progress: read.progress,
            opened_at: read.opened_at,
            confirmed_at: read.confirmed_at
        };
    }).filter((item) => item.id && item.status !== 'archived');
    items.sort((a, b) => {
        const aOpen = a.kind === 'mandatory' && !a.confirmed_at ? 0 : 1;
        const bOpen = b.kind === 'mandatory' && !b.confirmed_at ? 0 : 1;
        if (aOpen !== bOpen) return aOpen - bOpen;
        return new Date(b.created_at || 0) - new Date(a.created_at || 0);
    });
    return items;
}

function renderMyDocuments(items) {
    const host = document.getElementById('myDocs');
    if (!host) return;
    host.innerHTML = '';
    if (!items.length) {
        host.innerHTML = '<p class="empty-whisper">Пока документов нет — налейте чай ☕</p>';
        return;
    }
    items.forEach((item) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'card doc-item';
        const title = document.createElement('h2');
        title.textContent = item.title || 'Без названия';
        if (item.kind === 'mandatory' && !item.confirmed_at) {
            const badge = document.createElement('span');
            badge.className = 'badge';
            badge.textContent = 'Требует ознакомления';
            title.appendChild(badge);
        }
        const meta = document.createElement('p');
        meta.className = 'meta';
        const parts = [
            item.category,
            item.created_at ? new Date(item.created_at).toLocaleDateString('ru-RU') : '',
            item.deadline ? 'срок ' + new Date(item.deadline).toLocaleDateString('ru-RU') : '',
            readStatus(item)
        ].filter(Boolean);
        meta.textContent = parts.join(' · ');
        button.appendChild(title);
        button.appendChild(meta);
        button.addEventListener('click', () => openDocument(item));
        host.appendChild(button);
    });
}

function paintConfirm(doc) {
    const button = document.getElementById('confirmBtn');
    const label = document.getElementById('confirmedLabel');
    const hint = document.getElementById('viewerHint');
    if (doc.kind !== 'mandatory') {
        button.hidden = true;
        label.hidden = true;
        hint.textContent = '';
        return;
    }
    if (doc.confirmed_at) {
        button.hidden = true;
        label.hidden = false;
        label.textContent = 'Ознакомлено ' + formatWhen(doc.confirmed_at);
        hint.textContent = '';
        return;
    }
    label.hidden = true;
    button.hidden = false;
    const progress = doc.progress || 0;
    button.disabled = progress < 100;
    hint.textContent = progress >= 100 ? '' : (progress > 0 ? 'Прочитано ' + progress + '%' : 'Откройте документ до конца');
}

async function persistProgress(force) {
    if (!viewerState || viewerState.doc.confirmed_at) return;
    const progress = viewerState.doc.progress || 0;
    const now = Date.now();
    if (!force && viewerState.lastSave && now - viewerState.lastSave < 2000) {
        pendingProgress = progress;
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => persistProgress(true), 2000);
        return;
    }
    pendingProgress = null;
    viewerState.lastSave = now;
    const row = {
        document_id: viewerState.doc.id,
        user_id: viewerState.userId,
        progress: progress
    };
    if (!viewerState.doc.opened_at) {
        row.opened_at = new Date().toISOString();
        viewerState.doc.opened_at = row.opened_at;
    }
    const { error } = await supabase.from('document_reads').upsert(row, { onConflict: 'document_id,user_id' });
    if (!error) paintConfirm(viewerState.doc);
}

function setProgress(value) {
    if (!viewerState || viewerState.doc.confirmed_at) return;
    const next = Math.max(0, Math.min(100, Math.round(value)));
    if (viewerState.doc.progress && next < viewerState.doc.progress && next < 100) {
        // Откат страницы не стирает уже достигнутый прогресс.
    }
    const kept = Math.max(viewerState.doc.progress || 0, next);
    viewerState.doc.progress = kept;
    paintConfirm(viewerState.doc);
    persistProgress(kept >= 100);
}

function fileKind(path) {
    const ext = (String(path || '').split('.').pop() || '').toLowerCase();
    if (ext === 'pdf') return 'pdf';
    if (ext === 'docx') return 'docx';
    if (ext === 'xlsx') return 'xlsx';
    if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'].includes(ext)) return 'image';
    return 'other';
}

async function signedDiaryUrl(path) {
    const { data, error } = await supabase.storage.from('diary').createSignedUrl(path, 60 * 8);
    if (error || !data || !data.signedUrl) throw error || new Error('signed');
    return data.signedUrl;
}

async function renderPdf(url) {
    const body = document.getElementById('viewerBody');
    const tools = document.getElementById('viewerTools');
    const pdfjs = await import('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
    const pdf = await pdfjs.getDocument(url).promise;
    let page = 1;
    const canvas = document.createElement('canvas');
    const counter = document.createElement('span');
    const prev = document.createElement('button');
    const next = document.createElement('button');
    prev.type = 'button';
    next.type = 'button';
    prev.textContent = 'Назад';
    next.textContent = 'Вперёд';
    tools.innerHTML = '';
    tools.append(prev, counter, next);
    body.innerHTML = '';
    body.appendChild(canvas);
    async function show() {
        const pdfPage = await pdf.getPage(page);
        const viewport = pdfPage.getViewport({ scale: 1.2 });
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await pdfPage.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        counter.textContent = 'стр. ' + page + ' из ' + pdf.numPages;
        prev.disabled = page <= 1;
        next.disabled = page >= pdf.numPages;
        setProgress((page / pdf.numPages) * 100);
    }
    prev.addEventListener('click', () => { if (page > 1) { page -= 1; show(); } });
    next.addEventListener('click', () => { if (page < pdf.numPages) { page += 1; show(); } });
    await show();
}

async function renderScrollable(html) {
    const body = document.getElementById('viewerBody');
    const box = document.createElement('div');
    box.className = 'scroll-doc';
    box.innerHTML = html;
    body.innerHTML = '';
    body.appendChild(box);
    const measure = () => {
        const height = box.scrollHeight || 1;
        setProgress(((box.scrollTop + box.clientHeight) / height) * 100);
    };
    box.addEventListener('scroll', measure);
    requestAnimationFrame(measure);
}

async function renderDocx(url) {
    const mammoth = await import('https://cdn.jsdelivr.net/npm/mammoth@1.8.0/+esm');
    const buffer = await fetch(url).then((response) => response.arrayBuffer());
    const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
    await renderScrollable(result.value || '<p>Пустой документ.</p>');
}

async function renderXlsx(url) {
    const XLSX = await import('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm');
    const buffer = await fetch(url).then((response) => response.arrayBuffer());
    const book = XLSX.read(buffer, { type: 'array' });
    const sheet = book.Sheets[book.SheetNames[0]];
    const html = XLSX.utils.sheet_to_html(sheet);
    await renderScrollable(html.replace('<table', '<table class="sheet-table"'));
}

function renderImage(url) {
    const body = document.getElementById('viewerBody');
    const box = document.createElement('div');
    box.className = 'scroll-doc';
    const img = document.createElement('img');
    img.alt = '';
    img.style.maxWidth = '100%';
    img.src = url;
    box.appendChild(img);
    body.innerHTML = '';
    body.appendChild(box);
    img.addEventListener('load', () => {
        const height = box.scrollHeight || 1;
        setProgress(((box.scrollTop + box.clientHeight) / height) * 100);
    });
    box.addEventListener('scroll', () => {
        const height = box.scrollHeight || 1;
        setProgress(((box.scrollTop + box.clientHeight) / height) * 100);
    });
}

function renderUnsupported(url, name) {
    const body = document.getElementById('viewerBody');
    body.innerHTML = '';
    const text = document.createElement('p');
    text.textContent = 'Формат не поддерживается для просмотра.';
    const link = document.createElement('a');
    link.href = url;
    link.download = name || '';
    link.textContent = 'Скачать';
    body.append(text, link);
}

async function openDocument(item) {
    const viewer = document.getElementById('docViewer');
    const errorEl = document.getElementById('viewerError');
    errorEl.textContent = '';
    document.getElementById('viewerTitle').textContent = item.title || '';
    document.getElementById('viewerTools').innerHTML = '';
    document.getElementById('viewerBody').innerHTML = 'Открываю…';
    viewer.hidden = false;
    viewerState = {
        doc: Object.assign({}, item),
        userId: item._userId,
        lastSave: 0
    };
    paintConfirm(viewerState.doc);
    if (!item.storage_path) {
        errorEl.textContent = 'У документа нет файла.';
        return;
    }
    try {
        const url = await signedDiaryUrl(item.storage_path);
        const kind = fileKind(item.storage_path);
        if (!viewerState.doc.opened_at) await persistProgress(true);
        if (kind === 'pdf') await renderPdf(url);
        else if (kind === 'docx') await renderDocx(url);
        else if (kind === 'xlsx') await renderXlsx(url);
        else if (kind === 'image') renderImage(url);
        else renderUnsupported(url, item.storage_path.split('/').pop());
    } catch (error) {
        errorEl.textContent = 'Не удалось открыть документ.';
    }
}

function isoDate(value) {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return date.getFullYear() + '-' + month + '-' + day;
}

function todayIso() {
    return isoDate(new Date());
}

function noteLabel(note) {
    if (note.title && note.title.trim()) return note.title.trim();
    const line = String(note.body || '').split('\n').map((part) => part.trim()).find(Boolean);
    return line || 'Без названия';
}

function setupPersonal(user) {
    if (!document.getElementById('noteList')) return;
    const noteState = { items: [], current: null, timer: 0, month: new Date() };
    const taskState = { items: [] };
    let docMarks = [];

    const noteList = document.getElementById('noteList');
    const noteStatus = document.getElementById('noteStatus');
    const editor = document.getElementById('noteEditor');
    const titleInput = document.getElementById('noteTitle');
    const bodyInput = document.getElementById('noteBody');
    const pinBtn = document.getElementById('pinNoteBtn');

    function showNotes() {
        const query = document.getElementById('noteSearch').value.trim().toLowerCase();
        const items = noteState.items.filter((note) => {
            if (!query) return true;
            return (note.title || '').toLowerCase().includes(query) || (note.body || '').toLowerCase().includes(query);
        }).slice().sort((a, b) => {
            if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
            return new Date(b.updated_at || 0) - new Date(a.updated_at || 0);
        });
        noteList.innerHTML = '';
        if (!noteState.items.length) {
            noteList.innerHTML = '<p class="empty-whisper">Здесь будут ваши заметки — начните с новой</p>';
            return;
        }
        items.forEach((note) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'note-item';
            const when = note.updated_at ? new Date(note.updated_at).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }) : '';
            button.textContent = (note.pinned ? '📌 ' : '') + noteLabel(note) + (when ? ' · ' + when : '');
            button.addEventListener('click', () => openNote(note));
            noteList.appendChild(button);
        });
    }

    function openNote(note) {
        noteState.current = note;
        editor.hidden = false;
        titleInput.value = note.title || '';
        bodyInput.value = note.body || '';
        pinBtn.textContent = note.pinned ? 'Открепить' : 'Закрепить';
        noteStatus.textContent = 'Сохранено';
    }

    async function saveCurrent() {
        const note = noteState.current;
        if (!note) return;
        note.title = titleInput.value;
        note.body = bodyInput.value;
        note.updated_at = new Date().toISOString();
        noteStatus.textContent = 'Сохраняю…';
        const { error } = await supabase.from('notes').upsert({
            id: note.id,
            user_id: user.id,
            title: note.title,
            body: note.body,
            pinned: !!note.pinned,
            updated_at: note.updated_at
        }, { onConflict: 'id' });
        noteStatus.textContent = error ? 'Не сохранилось' : 'Сохранено';
        showNotes();
    }

    function scheduleSave() {
        noteStatus.textContent = 'Сохраняю…';
        clearTimeout(noteState.timer);
        noteState.timer = setTimeout(saveCurrent, 1000);
    }

    titleInput.addEventListener('input', scheduleSave);
    bodyInput.addEventListener('input', scheduleSave);
    document.getElementById('noteSearch').addEventListener('input', showNotes);
    document.getElementById('newNoteBtn').addEventListener('click', async () => {
        const id = crypto.randomUUID();
        const note = { id: id, title: '', body: '', pinned: false, updated_at: new Date().toISOString() };
        noteState.items.unshift(note);
        openNote(note);
        await saveCurrent();
    });
    pinBtn.addEventListener('click', () => {
        if (!noteState.current) return;
        noteState.current.pinned = !noteState.current.pinned;
        pinBtn.textContent = noteState.current.pinned ? 'Открепить' : 'Закрепить';
        scheduleSave();
    });
    document.getElementById('deleteNoteBtn').addEventListener('click', async () => {
        const note = noteState.current;
        if (!note) return;
        if (!confirm('Удалить заметку?')) return;
        await supabase.from('notes').delete().eq('id', note.id);
        noteState.items = noteState.items.filter((item) => item.id !== note.id);
        noteState.current = null;
        editor.hidden = true;
        noteStatus.textContent = '';
        showNotes();
    });

    function showTasks() {
        const today = todayIso();
        const host = document.getElementById('taskList');
        const items = taskState.items.slice().sort((a, b) => {
            if (a.done !== b.done) return a.done ? 1 : -1;
            return String(a.due_date || '9999').localeCompare(String(b.due_date || '9999'));
        });
        host.innerHTML = '';
        if (!taskState.items.length) {
            host.innerHTML = '<p class="empty-whisper">Задач нет — свободный вечер!</p>';
            paintWelcome();
            return;
        }
        items.forEach((task) => {
            const row = document.createElement('div');
            row.className = 'task-item' + (task.done ? ' done' : '');
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.checked = !!task.done;
            const text = document.createElement('span');
            text.textContent = task.text || '';
            const due = document.createElement('input');
            due.type = 'date';
            due.value = task.due_date || '';
            if (!task.done && task.due_date === today) due.className = 'due-today';
            if (!task.done && task.due_date && task.due_date < today) due.className = 'due-late';
            box.addEventListener('change', async () => {
                task.done = box.checked;
                await supabase.from('tasks').update({ done: task.done }).eq('id', task.id);
                showTasks();
                drawCalendar();
            });
            due.addEventListener('change', async () => {
                task.due_date = due.value || null;
                await supabase.from('tasks').update({ due_date: task.due_date }).eq('id', task.id);
                showTasks();
                drawCalendar();
            });
            row.append(box, text, due);
            host.appendChild(row);
        });
        paintWelcome();
    }

    function paintWelcome() {
        const todayHost = document.getElementById('welcomeToday');
        const soonHost = document.getElementById('welcomeSoon');
        if (!todayHost || !soonHost) return;
        const today = todayIso();
        const lines = [];
        taskState.items.filter((task) => !task.done && task.due_date === today).forEach((task) => lines.push(task.text));
        docMarks.filter((doc) => doc.day === today).forEach((doc) => lines.push('Документ: ' + doc.title));
        todayHost.textContent = lines.length ? lines.join('\n') : 'На сегодня спокойно.';
        const soon = taskState.items
            .filter((task) => !task.done && task.due_date)
            .slice()
            .sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)))
            .slice(0, 5);
        soonHost.textContent = soon.length
            ? soon.map((task) => task.due_date + ' · ' + task.text).join('\n')
            : 'Ближайших сроков нет.';
        todayHost.style.whiteSpace = 'pre-line';
        soonHost.style.whiteSpace = 'pre-line';
    }

    function openSpread(index) {
        document.dispatchEvent(new CustomEvent('diary-open', { detail: index }));
    }
    document.getElementById('welcomeNote').addEventListener('click', () => {
        openSpread(2);
        document.getElementById('newNoteBtn').click();
    });
    document.getElementById('welcomeTask').addEventListener('click', () => {
        openSpread(3);
        const field = document.getElementById('taskText');
        if (field) field.focus();
    });
    document.getElementById('welcomeDocs').addEventListener('click', () => openSpread(1));
    const welcomeAdmin = document.getElementById('welcomeAdmin');
    if (welcomeAdmin) welcomeAdmin.addEventListener('click', () => { location.href = 'admin.html'; });

    document.getElementById('taskForm').addEventListener('submit', async (event) => {
        event.preventDefault();
        const text = document.getElementById('taskText').value.trim();
        if (!text) return;
        const due = document.getElementById('taskDue').value || null;
        const { data, error } = await supabase.from('tasks').insert({
            user_id: user.id,
            text: text,
            due_date: due,
            done: false
        }).select('id, text, due_date, done, created_at').single();
        if (!error && data) {
            taskState.items.push(data);
            document.getElementById('taskText').value = '';
            document.getElementById('taskDue').value = '';
            showTasks();
            drawCalendar();
        }
    });
    document.getElementById('clearDoneBtn').addEventListener('click', async () => {
        const done = taskState.items.filter((task) => task.done);
        if (!done.length) return;
        await supabase.from('tasks').delete().in('id', done.map((task) => task.id));
        taskState.items = taskState.items.filter((task) => !task.done);
        showTasks();
        drawCalendar();
    });

    function marksFor(day) {
        const tasks = taskState.items.filter((task) => task.due_date === day && !task.done);
        const docs = docMarks.filter((doc) => doc.day === day);
        return { tasks: tasks, docs: docs };
    }

    function drawCalendar(selected) {
        const grid = document.getElementById('calGrid');
        const title = document.getElementById('calTitle');
        const year = noteState.month.getFullYear();
        const month = noteState.month.getMonth();
        title.textContent = noteState.month.toLocaleString('ru-RU', { month: 'long', year: 'numeric' });
        grid.innerHTML = '';
        ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].forEach((name) => {
            const cell = document.createElement('div');
            cell.className = 'cal-head';
            cell.textContent = name;
            grid.appendChild(cell);
        });
        const first = new Date(year, month, 1);
        const pad = (first.getDay() + 6) % 7;
        const days = new Date(year, month + 1, 0).getDate();
        for (let i = 0; i < pad; i++) grid.appendChild(document.createElement('div'));
        const today = todayIso();
        for (let day = 1; day <= days; day++) {
            const date = year + '-' + String(month + 1).padStart(2, '0') + '-' + String(day).padStart(2, '0');
            const button = document.createElement('button');
            button.type = 'button';
            if (date === today) button.className = 'cal-today';
            const marks = marksFor(date);
            button.innerHTML = String(day) + '<span class="dots">' +
                (marks.tasks.length ? '<span class="dot-task">●</span>' : '') +
                (marks.docs.length ? '<span class="dot-doc">●</span>' : '') +
                '</span>';
            button.addEventListener('click', () => showDay(date));
            grid.appendChild(button);
        }
        if (selected) showDay(selected);
    }

    function showDay(day) {
        const host = document.getElementById('calDay');
        const marks = marksFor(day);
        const lines = ['Дата ' + new Date(day + 'T12:00:00').toLocaleDateString('ru-RU')];
        marks.tasks.forEach((task) => lines.push('Задача: ' + task.text));
        marks.docs.forEach((doc) => lines.push('Документ: ' + doc.title));
        if (!marks.tasks.length && !marks.docs.length) lines.push('На этот день ничего не назначено.');
        host.textContent = lines.join('\n');
        host.style.whiteSpace = 'pre-line';
    }

    document.getElementById('calPrev').addEventListener('click', () => {
        noteState.month = new Date(noteState.month.getFullYear(), noteState.month.getMonth() - 1, 1);
        drawCalendar();
    });
    document.getElementById('calNext').addEventListener('click', () => {
        noteState.month = new Date(noteState.month.getFullYear(), noteState.month.getMonth() + 1, 1);
        drawCalendar();
    });

    Promise.all([
        supabase.from('notes').select('id, title, body, pinned, updated_at').eq('user_id', user.id),
        supabase.from('tasks').select('id, text, due_date, done, created_at').eq('user_id', user.id),
        loadMyDocuments(user)
    ]).then(([notesRes, tasksRes, docs]) => {
        if (!notesRes.error) noteState.items = notesRes.data || [];
        if (!tasksRes.error) taskState.items = tasksRes.data || [];
        docMarks = (docs || []).filter((doc) => doc.kind === 'mandatory' && doc.deadline).map((doc) => ({
            day: isoDate(doc.deadline),
            title: doc.title || 'Документ'
        }));
        showNotes();
        showTasks();
        drawCalendar(todayIso());
    });
}

function setupTeacherDocuments(user) {
    const host = document.getElementById('myDocs');
    if (!host) return;
    const reload = () => loadMyDocuments(user).then((items) => {
        items.forEach((item) => { item._userId = user.id; });
        renderMyDocuments(items);
    }).catch(() => {
        host.textContent = 'Не удалось загрузить документы.';
    });
    reload();
    document.getElementById('viewerClose').addEventListener('click', () => {
        document.getElementById('docViewer').hidden = true;
        document.getElementById('viewerBody').innerHTML = '';
        viewerState = null;
        reload();
    });
    document.getElementById('confirmBtn').addEventListener('click', async () => {
        if (!viewerState || viewerState.doc.progress < 100 || viewerState.doc.confirmed_at) return;
        const confirmedAt = new Date().toISOString();
        const { error } = await supabase.from('document_reads').upsert({
            document_id: viewerState.doc.id,
            user_id: user.id,
            progress: 100,
            opened_at: viewerState.doc.opened_at || confirmedAt,
            confirmed_at: confirmedAt
        }, { onConflict: 'document_id,user_id' });
        if (error) {
            document.getElementById('viewerError').textContent = 'Не удалось подтвердить ознакомление.';
            return;
        }
        viewerState.doc.confirmed_at = confirmedAt;
        viewerState.doc.progress = 100;
        paintConfirm(viewerState.doc);
    });
}

function bindLogout() {
    const button = document.getElementById('logoutBtn');
    if (!button || button.dataset.bound) return;
    button.dataset.bound = '1';
    button.addEventListener('click', async () => {
        await supabase.auth.signOut();
        location.replace('login.html');
    });
}

setupLogin().then((isLogin) => {
    if (isLogin) return;
    return Promise.all([setupHome(), setupAdmin()]);
});
