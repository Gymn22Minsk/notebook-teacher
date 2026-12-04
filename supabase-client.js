// Единый клиент Supabase для всего проекта.
// Ключи: window.SUPABASE_URL / window.SUPABASE_ANON_KEY.
// Локально их публикует config.js, на GitHub Pages — fallback в notebook.html.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const url = globalThis.SUPABASE_URL;
const anonKey = globalThis.SUPABASE_ANON_KEY;

if (!url || !anonKey) {
    throw new Error('Supabase не настроен: нет SUPABASE_URL или SUPABASE_ANON_KEY');
}

export const supabase = createClient(url, anonKey);
