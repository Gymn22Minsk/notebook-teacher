// Замены Firestore для блокнота. Имена и момент вызова те же, что у старых функций в app.js.
// Состояние страницы (activeCustomDocuments, isFirebaseReady и остальные let) живёт в app.js.

let notebookSupabaseClient = null;

function notebookSupabase() {
    if (notebookSupabaseClient) return Promise.resolve(notebookSupabaseClient);
    return import('./supabase-client.js').then((mod) => {
        notebookSupabaseClient = mod.supabase;
        isFirebaseReady = true;
        return notebookSupabaseClient;
    }).catch(() => {
        isFirebaseReady = false;
        return null;
    });
}

function fileFromRow(row) {
    if (!row || !row.name) return null;
    return {
        name: row.name,
        storageName: row.storage_name || '',
        url: row.url || '',
        type: row.file_type || '',
        sectionId: row.section_id || '',
        subfolderId: row.subfolder_id || '',
        size: row.size,
        order: row.sort_order ?? 0,
        uploadedAt: row.uploaded_at || null
    };
}

function folderFromRow(row) {
    if (!row) return null;
    return {
        id: row.id,
        label: row.name || '',
        sectionId: row.section_id || ''
    };
}

function folderToRow(folder) {
    return {
        id: folder.id,
        name: folder.label || folder.name || '',
        section_id: folder.sectionId || folder.section_id || null,
        sort_order: folder.sort_order ?? folder.order ?? 0
    };
}

function rememberFile(fileObj) {
    if (!fileObj || !fileObj.name) return;
    const localData = localUploadedDocs[fileObj.name];
    if (localData && localData.base64) fileObj.base64 = localData.base64;
    activeCustomDocuments[fileObj.name] = fileObj;
    saveDocToDB(fileObj.name, fileObj);
}

async function sessionIsAdmin(sb) {
    const { data } = await sb.auth.getSession();
    const user = data.session && data.session.user;
    if (!user) return false;
    const { data: profile, error } = await sb.from('profiles').select('role').eq('id', user.id).maybeSingle();
    if (error || !profile) return false;
    return profile.role === 'admin';
}

function subscribeQuiet(sb, table, handler) {
    try {
        sb.channel('notebook-' + table)
            .on('postgres_changes', { event: '*', schema: 'public', table: table }, handler)
            .subscribe(() => {});
    } catch (e) {
        /* разовый sync уже выполнен */
    }
}

async function syncWithFirebase() {
    const sb = await notebookSupabase();
    if (!sb) return;
    try {
        const { data, error } = await sb.from('notebook_files').select('*');
        if (error) throw error;
        let count = 0;
        (data || []).forEach((row) => {
            const fileObj = fileFromRow(row);
            if (!fileObj) return;
            rememberFile(fileObj);
            count++;
        });
        isFirebaseReady = true;
        console.log('Синхронизировано файлов: ' + count);
        renderAllFilesLists();
    } catch (error) {
        console.error('Синхронизация файлов не выполнена:', error);
        isFirebaseReady = false;
    }
}

let firebaseRenderTimeout;
function listenToFirebaseChanges() {
    notebookSupabase().then((sb) => {
        if (!sb) return;
        subscribeQuiet(sb, 'notebook_files', (payload) => {
            const event = payload.eventType;
            if (event === 'DELETE') {
                const name = payload.old && payload.old.name;
                if (name) {
                    delete activeCustomDocuments[name];
                    delete localUploadedDocs[name];
                    deleteDocFromDB(name);
                }
            } else {
                rememberFile(fileFromRow(payload.new));
            }
            clearTimeout(firebaseRenderTimeout);
            firebaseRenderTimeout = setTimeout(() => renderAllFilesLists(), 300);
        });
        subscribeQuiet(sb, 'notebook_page_content', (payload) => {
            if (suppressPageContentListener) return;
            if (payload.eventType === 'DELETE') return;
            const row = payload.new;
            if (!row) return;
            const count = applyPageContentBundle({
                pages: row.pages,
                contentVersion: row.content_version
            });
            if (!count) return;
            clearTimeout(firebaseRenderTimeout);
            firebaseRenderTimeout = setTimeout(() => {
                if (isAdminActive && document.activeElement && document.activeElement.closest && document.activeElement.closest('.editable-content')) {
                    return;
                }
                const savedNotes = document.getElementById('teacherNotes') && document.getElementById('teacherNotes').value;
                createPages();
                applySpread();
                if (savedNotes !== undefined) {
                    const el = document.getElementById('teacherNotes');
                    if (el) el.value = savedNotes;
                }
                renderAllFilesLists();
            }, 300);
        });
    });
}

async function syncFoldersWithFirebase() {
    const sb = await notebookSupabase();
    if (!sb) return;
    try {
        const { data, error } = await sb.from('notebook_folders').select('*');
        if (error) throw error;
        (data || []).forEach((row) => {
            const folder = folderFromRow(row);
            if (!folder || !folder.id) return;
            if (!activeFolders.find((f) => f.id === folder.id)) {
                activeFolders.push(folder);
                localFolders.push(folder);
            }
        });
        if (await sessionIsAdmin(sb)) {
            const known = new Set((data || []).map((row) => row.id));
            for (const folder of localFolders) {
                if (!known.has(folder.id)) await saveFolderToFirebase(folder);
            }
        }
        localStorage.setItem('local_teacher_notebook_folders', JSON.stringify(localFolders));
        console.log('Синхронизировано папок: ' + (data || []).length + ', локальных: ' + localFolders.length);
    } catch (error) {
        console.error('Синхронизация папок не выполнена:', error);
    }
}

async function saveFolderToFirebase(folder) {
    const sb = await notebookSupabase();
    if (!isFirebaseReady || !sb) return;
    const { error } = await sb.from('notebook_folders').upsert(folderToRow(folder), { onConflict: 'id' });
    if (error) console.error('Не удалось сохранить папку:', error);
}

async function deleteFolderFromFirebase(folderId) {
    const sb = await notebookSupabase();
    if (!isFirebaseReady || !sb) return;
    const { error } = await sb.from('notebook_folders').delete().eq('id', folderId);
    if (error) console.error('Не удалось удалить папку:', error);
}

let firebaseFolderRenderTimeout;
function listenToFirebaseFolderChanges() {
    notebookSupabase().then((sb) => {
        if (!sb) return;
        subscribeQuiet(sb, 'notebook_folders', (payload) => {
            if (payload.eventType === 'DELETE') {
                const id = payload.old && payload.old.id;
                const idx = activeFolders.findIndex((f) => f.id === id);
                if (idx > -1) activeFolders.splice(idx, 1);
                localFolders = localFolders.filter((f) => f.id !== id);
            } else {
                const folder = folderFromRow(payload.new);
                if (folder && !activeFolders.find((f) => f.id === folder.id)) {
                    activeFolders.push(folder);
                    localFolders.push(folder);
                }
            }
            localStorage.setItem('local_teacher_notebook_folders', JSON.stringify(localFolders));
            clearTimeout(firebaseFolderRenderTimeout);
            firebaseFolderRenderTimeout = setTimeout(() => {
                syncFoldersIntoDOM();
                renderAllFilesLists();
            }, 300);
        });
    });
}

async function syncPageContentWithFirebase() {
    const sb = await notebookSupabase();
    if (!sb) return;
    try {
        const { data, error } = await sb.from('notebook_page_content').select('*').eq('id', PAGE_CONTENT_DOC_ID).maybeSingle();
        if (error) throw error;
        let count = 0;
        if (data) {
            count = applyPageContentBundle({ pages: data.pages, contentVersion: data.content_version });
        }
        console.log('Синхронизировано текстов страниц: ' + count);
    } catch (error) {
        console.error('Синхронизация текстов страниц не выполнена:', error);
    }
}

async function savePageContentToFirebase(pageId, html) {
    if (!pageId || pageId === 'notes') return;
    if (lastSavedPageHtml[pageId] === html) return;
    activeEditedPageHTML[pageId] = html;
    localEditedPageHTML[pageId] = html;
    return saveAllPageContentToFirebase({ [pageId]: html });
}

async function migratePageContentIfNeeded() {
    const sb = await notebookSupabase();
    if (!isFirebaseReady || !sb) return;
    try {
        const { data, error } = await sb.from('notebook_page_content').select('content_version').eq('id', PAGE_CONTENT_DOC_ID).maybeSingle();
        if (error) throw error;
        if (data && data.content_version === NOTEBOOK_CONTENT_VERSION) return;
        if (!(await sessionIsAdmin(sb))) return;
        const pages = {};
        document.querySelectorAll('.editable-content[data-page-id]').forEach((el) => {
            const id = el.dataset.pageId;
            if (!id || id === 'notes' || id === 'endleaf') return;
            pages[id] = el.innerHTML;
        });
        await saveAllPageContentToFirebase(pages);
        console.log('Тексты страниц обновлены (' + NOTEBOOK_CONTENT_VERSION + ')');
    } catch (e) {
        console.warn('Не удалось обновить тексты страниц:', e);
    }
}

async function saveAllPageContentToFirebase(pagesPatch) {
    const sb = await notebookSupabase();
    if (!isFirebaseReady || !sb) {
        console.warn('Облако не готово — тексты страниц сохранены только локально');
        return false;
    }
    if (!pagesPatch || !Object.keys(pagesPatch).length) return true;
    try {
        suppressPageContentListener = true;
        const { data, error: readError } = await sb.from('notebook_page_content').select('pages').eq('id', PAGE_CONTENT_DOC_ID).maybeSingle();
        if (readError) throw readError;
        const pages = (data && data.pages && typeof data.pages === 'object') ? Object.assign({}, data.pages) : {};
        Object.keys(pagesPatch).forEach((pageId) => {
            if (!pageId || pageId === 'notes') return;
            pages[pageId] = pagesPatch[pageId];
            lastSavedPageHtml[pageId] = pagesPatch[pageId];
        });
        const { error } = await sb.from('notebook_page_content').upsert({
            id: PAGE_CONTENT_DOC_ID,
            pages: pages,
            content_version: NOTEBOOK_CONTENT_VERSION,
            updated_at: new Date().toISOString()
        }, { onConflict: 'id' });
        if (error) throw error;
        console.log('Тексты страниц сохранены в облако (' + Object.keys(pagesPatch).join(', ') + ')');
        showSaveToast('Сохранено в облако', 'success');
        return true;
    } catch (e) {
        console.error('Не удалось сохранить тексты страниц:', e);
        showSaveToast('Ошибка сохранения', 'error');
        return false;
    } finally {
        setTimeout(() => { suppressPageContentListener = false; }, 800);
    }
}

function listenToFirebasePageContentChanges() {
    // Тексты приходят в listenToFirebaseChanges.
}

async function saveNotebookFileRow(docData) {
    const sb = await notebookSupabase();
    if (!sb) throw new Error('Supabase не готов');
    const { error } = await sb.from('notebook_files').upsert({
        name: docData.name,
        storage_name: docData.storageName || null,
        url: docData.url || null,
        file_type: docData.type || docData.fileType || null,
        section_id: docData.sectionId || null,
        subfolder_id: docData.subfolderId || '',
        size: docData.size ?? null,
        sort_order: docData.order ?? 0,
        uploaded_at: docData.uploadedAt || new Date().toISOString()
    }, { onConflict: 'name' });
    if (error) throw error;
}

async function deleteNotebookFileRow(filename) {
    const sb = await notebookSupabase();
    if (!sb) throw new Error('Supabase не готов');
    const { error } = await sb.from('notebook_files').delete().eq('name', filename);
    if (error) throw error;
}
