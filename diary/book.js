const book = document.getElementById('diaryBook');
if (book) {
    const spreads = Array.from(book.querySelectorAll('.spread'));
    const label = document.getElementById('spreadLabel');
    const bookmarks = document.getElementById('bookmarks');
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const mobileQuery = window.matchMedia('(max-width: 900px)');
    let index = 0;
    let leaf = 0;
    let busy = false;

    document.querySelectorAll('.page-date').forEach((node) => {
        node.textContent = new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
    });

    spreads.forEach((spread, i) => {
        const tab = document.createElement('button');
        tab.type = 'button';
        tab.textContent = spread.dataset.title || ('Разворот ' + (i + 1));
        tab.addEventListener('click', () => go(i, 0));
        bookmarks.appendChild(tab);
    });

    function leaves(spread) {
        return spread.classList.contains('spread-wide') ? 1 : 2;
    }

    function paint() {
        const mobile = mobileQuery.matches;
        spreads.forEach((spread, i) => {
            spread.hidden = i !== index;
            spread.classList.toggle('show-right', mobile && leaf === 1);
        });
        bookmarks.querySelectorAll('button').forEach((tab, i) => {
            tab.classList.toggle('is-active', i === index);
        });
        book.style.setProperty('--pages-left', index);
        book.style.setProperty('--pages-right', Math.max(0, spreads.length - 1 - index));
        const title = spreads[index].dataset.title || '';
        label.textContent = mobile && leaves(spreads[index]) === 2
            ? title + (leaf === 0 ? ' · левая' : ' · правая')
            : title;
    }

    function go(next, nextLeaf) {
        if (next < 0 || next >= spreads.length || busy) return;
        const maxLeaf = leaves(spreads[next]) - 1;
        nextLeaf = Math.max(0, Math.min(maxLeaf, nextLeaf || 0));
        if (next === index && nextLeaf === leaf) return;
        const apply = () => {
            index = next;
            leaf = nextLeaf;
            paint();
            busy = false;
        };
        if (reduce) {
            apply();
            return;
        }
        busy = true;
        book.classList.toggle('turn-forward', next > index);
        book.classList.toggle('turn-back', next < index);
        spreads[index].classList.add('turning');
        setTimeout(() => {
            spreads[index].classList.remove('turning');
            apply();
        }, 700);
    }

    function step(dir) {
        const mobile = mobileQuery.matches;
        if (mobile && leaves(spreads[index]) === 2) {
            const nextLeaf = leaf + dir;
            if (nextLeaf >= 0 && nextLeaf <= 1) {
                go(index, nextLeaf);
                return;
            }
        }
        go(index + dir, dir > 0 ? 0 : 1);
    }

    document.addEventListener('diary-open', (event) => go(Number(event.detail), 0));
    document.getElementById('nextSpread').addEventListener('click', () => step(1));
    document.getElementById('prevSpread').addEventListener('click', () => step(-1));
    document.addEventListener('keydown', (event) => {
        const tag = event.target && event.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (event.key === 'ArrowRight') step(1);
        if (event.key === 'ArrowLeft') step(-1);
    });

    let startX = 0;
    book.addEventListener('pointerdown', (event) => { startX = event.clientX; });
    book.addEventListener('pointerup', (event) => {
        const delta = event.clientX - startX;
        if (Math.abs(delta) < 50) return;
        step(delta < 0 ? 1 : -1);
    });
    mobileQuery.addEventListener('change', () => { leaf = 0; paint(); });

    const todayHost = document.getElementById('todayTasks');
    const taskList = document.getElementById('taskList');
    const viewer = document.getElementById('docViewer');
    const placeholder = document.getElementById('viewerPlaceholder');
    function todayKey() {
        const now = new Date();
        return now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    }
    function mirrorToday() {
        if (!todayHost || !taskList) return;
        const today = todayKey();
        const lines = [];
        taskList.querySelectorAll('.task-item').forEach((row) => {
            const due = row.querySelector('input[type="date"]');
            const text = row.querySelector('span');
            if (due && due.value === today && text) lines.push(text.textContent);
        });
        todayHost.textContent = lines.length ? lines.join('\n') : 'На сегодня задач нет.';
    }
    if (taskList) new MutationObserver(mirrorToday).observe(taskList, { childList: true, subtree: true });
    if (viewer && placeholder) {
        const syncViewer = () => { placeholder.hidden = !viewer.hidden; };
        new MutationObserver(syncViewer).observe(viewer, { attributes: true, attributeFilter: ['hidden'] });
        syncViewer();
    }
    paint();
}
