// Prospect AI v5.1 — popup.js with Dashboard Sync
let emailVersions = [], currentVersion = 0;

document.addEventListener('DOMContentLoaded', async () => {
    // Tabs
    document.querySelectorAll('.nav-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
            document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
            btn.classList.add('active');
            document.getElementById(btn.dataset.tab).classList.add('active');
            if (btn.dataset.tab === 'history') renderHistory();
        });
    });

    loadSettings();
    document.querySelectorAll('input[name="goal"]').forEach(r => {
        r.addEventListener('change', () => {
            document.getElementById('customGoal').style.display = r.value === 'custom' ? 'block' : 'none';
        });
    });
    document.getElementById('aiProvider').addEventListener('change', toggleProvider);
    document.getElementById('generateBtn').addEventListener('click', handleGenerate);
    document.getElementById('regenBtn')?.addEventListener('click', () => {
        document.getElementById('emailOutput').style.display = 'none';
        emailVersions = [];
        handleGenerate();
    });
    document.getElementById('saveBtn').addEventListener('click', saveSettings);
    document.getElementById('scanSiteBtn').addEventListener('click', scanMySite);
    document.getElementById('exportBtn').addEventListener('click', exportCSV);
    document.getElementById('clearHistoryBtn')?.addEventListener('click', clearHistory);
    document.getElementById('dashboardBtn').addEventListener('click', openDashboard);
    document.getElementById('openDashBtn')?.addEventListener('click', openDashboard);
    document.addEventListener('click', e => {
        if (e.target.classList.contains('vtab')) {
            const v = parseInt(e.target.dataset.v);
            if (!isNaN(v) && emailVersions[v]) showVersion(v);
        }
    });

    await autoScrape();
    await restoreEmails();
});

// ===== DASHBOARD =====
function openDashboard() {
    chrome.storage.local.get('outreachSettings', r => {
        const url = r.outreachSettings?.dashboardUrl || 'https://prospect-ai.vercel.app';
        chrome.tabs.create({ url: url + '/dashboard' });
    });
}

// ===== AI PROVIDER =====
function toggleProvider() {
    const p = document.getElementById('aiProvider').value, f = document.getElementById('keyField');
    if (p === 'none') { f.style.display = 'none'; return; }
    f.style.display = 'block';
    const m = { claude: ['sk-ant-...', 'console.anthropic.com'], openai: ['sk-...', 'platform.openai.com'], gemini: ['AIza...', 'aistudio.google.com'] };
    document.getElementById('apiKey').placeholder = m[p][0];
    document.getElementById('keyHint').textContent = `Get key from ${m[p][1]}`;
}

// ===== AUTO SCRAPE =====
async function autoScrape() {
    try {
        setScan('Scanning page...');
        const page = await scrapeTab();
        if (!page) { setScan('Could not scan page.'); return; }
        setScan('Looking for About page...');
        let about = null;
        try {
            const o = new URL(page.url).origin, urls = [];
            if (page.aboutLink) urls.push(page.aboutLink);
            ['/about', '/about-us', '/about/', '/about-us/', '/who-we-are', '/our-story', '/company'].forEach(p => {
                const f = o + p; if (!urls.includes(f)) urls.push(f);
            });
            for (const u of urls) {
                const d = await bgFetch(u);
                if (d?.paragraphs?.length >= 1) { about = d; break; }
            }
        } catch (e) {}
        const merged = merge(page, about);
        fillFields(merged);
        document.getElementById('scanBadge').textContent = merged.companyName || page.domain;
        setScan(`✓ ${page.domain}${about ? ' + About page' : ''}`);
    } catch (e) { setScan('Scan incomplete.'); }
}

function setScan(t) { document.getElementById('scanText').textContent = t; }

function scrapeTab() {
    return new Promise(res => {
        chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
            if (!tabs[0]) return res(null);
            chrome.tabs.sendMessage(tabs[0].id, { action: 'scrapeCurrentPage' }, r => {
                if (chrome.runtime.lastError || !r?.success) {
                    chrome.scripting.executeScript({ target: { tabId: tabs[0].id }, files: ['content.js'] }, () => {
                        setTimeout(() => chrome.tabs.sendMessage(tabs[0].id, { action: 'scrapeCurrentPage' }, r2 => res(r2?.data || null)), 500);
                    });
                } else res(r.data);
            });
        });
    });
}

function bgFetch(url) {
    return new Promise(res => chrome.runtime.sendMessage({ action: 'fetchAndParsePage', url }, r => res(r?.success ? r.data : null)));
}

function merge(page, about) {
    const m = { companyName: page.companyName || about?.companyName || '', domain: page.domain || '', website: page.url || '', description: '', services: [], mission: '', people: [], highlights: [], contactInfo: page.contactInfo || {}, socialLinks: page.socialLinks || {}, industry: '', email: '' };
    if (about?.paragraphs?.length) m.description = about.paragraphs.slice(0, 3).join(' ');
    else if (page.paragraphs?.length) m.description = page.paragraphs.slice(0, 2).join(' ');
    else if (page.meta?.description) m.description = page.meta.description;
    m.services = [...new Set([...(page.services || []), ...(about?.services || [])])].slice(0, 8);
    m.mission = about?.missionStatements?.[0] || page.missionStatements?.[0] || '';
    const allP = [...(about?.teamMembers || []), ...(page.leadership || []), ...(page.teamMembers || [])];
    const seen = new Set();
    m.people = allP.filter(p => { if (seen.has(p.name)) return false; seen.add(p.name); return true; }).slice(0, 5);
    const hl = [...(about?.stats || []), ...(page.stats || [])];
    if (page.heroText) hl.push(page.heroText);
    m.highlights = [...new Set(hl)].slice(0, 5);
    const emails = [...(page.contactInfo?.emails || []), ...(about?.contactInfo?.emails || [])];
    m.email = emails.find(e => !/(info@|hello@|support@|admin@|noreply@|no-reply@)/i.test(e)) || emails[0] || '';
    m.industry = inferInd(m.description + ' ' + m.services.join(' '));
    return m;
}

function inferInd(t) {
    const l = t.toLowerCase();
    for (const [kw, lb] of [
        [['saas', 'software', 'platform', 'tech', 'api'], 'Technology'],
        [['health', 'medical', 'patient'], 'Healthcare'],
        [['finance', 'bank', 'fintech'], 'Finance'],
        [['market', 'advertis', 'brand', 'agency'], 'Marketing'],
        [['real estate', 'property'], 'Real Estate'],
        [['ecommerce', 'retail', 'shop'], 'E-Commerce'],
        [['educat', 'learn', 'course'], 'Education'],
        [['consult', 'advisory'], 'Consulting'],
        [['construct', 'build', 'contractor', 'interior', 'design', 'renovation'], 'Construction/Design'],
        [['legal', 'law'], 'Legal']
    ]) if (kw.some(k => l.includes(k))) return lb;
    return '';
}

function fillFields(d) {
    let c = 0;
    const f = (id, v) => { if (v?.trim()) { document.getElementById(id).value = v.trim(); c++; } };
    f('targetCompany', d.companyName); f('whatTheyDo', d.description);
    f('theirServices', d.services.join(', ')); f('theirMission', d.mission);
    f('keyPeople', d.people.map(p => p.name).join(', '));
    f('highlights', d.highlights.join(' | ')); f('prospectWebsite', d.website);
    f('prospectEmail', d.email);
    if (d.people.length) document.getElementById('prospectName').placeholder = `e.g. ${d.people[0].name}`;
    document.getElementById('fieldCount').textContent = c;
}

// ===== SCAN MY SITE =====
async function scanMySite() {
    const url = document.getElementById('websiteUrl').value.trim();
    if (!url) return alert('Enter your website URL first');
    const btn = document.getElementById('scanSiteBtn'), st = document.getElementById('scanStatus');
    btn.disabled = true; btn.textContent = '...'; st.style.display = 'block'; st.textContent = 'Scanning...';
    try {
        const r = await new Promise((res, rej) => chrome.runtime.sendMessage({ action: 'scanMyWebsite', url }, r => r?.success ? res(r.data) : rej(new Error(r?.error || 'Failed'))));
        if (r.businessName) document.getElementById('businessName').value = r.businessName;
        if (r.businessDescription) document.getElementById('businessDescription').value = r.businessDescription;
        if (r.uniqueValue) document.getElementById('uniqueValue').value = r.uniqueValue;
        else if (r.mission) document.getElementById('uniqueValue').value = r.mission;
        const d = [];
        if (r.businessName) d.push(r.businessName);
        if (r.services?.length) d.push(`${r.services.length} services`);
        if (r.mission) d.push('Mission ✓');
        st.textContent = '✓ ' + (d.join(' · ') || 'Scanned');
    } catch (e) { st.textContent = '⚠ ' + e.message; }
    finally { btn.disabled = false; btn.textContent = 'Scan'; setTimeout(() => { st.style.display = 'none'; }, 6000); }
}

// ===== GENERATE =====
async function handleGenerate() {
    const s = await getSettings();
    if (!s?.yourName) {
        showErr('Add your name in Settings first.');
        document.querySelector('[data-tab="settings"]').click();
        return;
    }
    const name = document.getElementById('prospectName').value.trim();
    const goalR = document.querySelector('input[name="goal"]:checked');
    let goal = goalR.value;
    if (goal === 'custom') goal = document.getElementById('customGoal').value.trim() || 'Book a meeting';

    const payload = {
        aiProvider: s.aiProvider || 'none', apiKey: s.apiKey || '',
        senderInfo: {
            businessName: s.businessName || '', yourName: s.yourName || '',
            yourRole: s.yourRole || '', websiteUrl: s.websiteUrl || '',
            businessDescription: s.businessDescription || '', uniqueValue: s.uniqueValue || ''
        },
        prospectInfo: {
            companyName: document.getElementById('targetCompany').value,
            prospectName: name, website: document.getElementById('prospectWebsite').value,
            description: document.getElementById('whatTheyDo').value,
            services: document.getElementById('theirServices').value,
            mission: document.getElementById('theirMission').value,
            people: document.getElementById('keyPeople').value,
            highlights: document.getElementById('highlights').value, industry: ''
        },
        goal
    };

    const isAI = payload.aiProvider !== 'none' && payload.apiKey.length > 5;
    document.getElementById('loading').style.display = 'flex';
    document.getElementById('loadingText').textContent = isAI ? 'AI writing 3 versions...' : 'Writing 3 versions...';
    document.getElementById('emailOutput').style.display = 'none';
    document.getElementById('error').style.display = 'none';
    document.getElementById('generateBtn').disabled = true;

    const ls = [document.getElementById('ls1'), document.getElementById('ls2'), document.getElementById('ls3')];
    ls[0].className = 'ls active'; ls[1].className = 'ls'; ls[2].className = 'ls';
    const t1 = setTimeout(() => { ls[0].className = 'ls done'; ls[1].className = 'ls active'; }, isAI ? 2000 : 150);
    const t2 = setTimeout(() => { ls[1].className = 'ls done'; ls[2].className = 'ls active'; }, isAI ? 4000 : 300);

    try {
        const result = await new Promise((res, rej) =>
            chrome.runtime.sendMessage({ action: 'generateEmail', payload }, r =>
                r?.success ? res(r.email) : rej(new Error(r?.error || 'Failed'))
            )
        );
        try { emailVersions = JSON.parse(result); } catch (e) { emailVersions = [result]; }
        if (!Array.isArray(emailVersions)) emailVersions = [emailVersions];
        while (emailVersions.length < 3) emailVersions.push(emailVersions[0]);
        ls.forEach(l => l.className = 'ls done');

        // Save to local history
        saveGeneratedEmails();

        // Cache for popup reopen
        chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
            if (tabs[0]?.url) {
                chrome.storage.local.set({ ['emailCache_' + tabs[0].url]: { versions: emailVersions, time: Date.now() } });
            }
        });

        // Sync to dashboard
        syncToDashboard(goal);

        showVersion(0);
        setTimeout(() => document.getElementById('emailOutput').scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
    } catch (e) { showErr(e.message); }
    finally {
        clearTimeout(t1); clearTimeout(t2);
        document.getElementById('loading').style.display = 'none';
        document.getElementById('generateBtn').disabled = false;
    }
}

// ===== CLEAN + DISPLAY =====
function cleanEmailText(text) {
    return text
        .replace(/\*\*(?:ATTENTION|INTEREST|DESIRE|ACTION|P\.?S\.?|CTA|SUBJECT)[:\s]*\*\*\s*/gi, '')
        .replace(/^(?:ATTENTION|INTEREST|DESIRE|ACTION|P\.?S\.?|CTA)[:\s]+/gi, '')
        .replace(/\*\*/g, '')
        .trim();
}

function showVersion(idx) {
    currentVersion = idx;
    const email = emailVersions[idx] || '';
    const lines = email.split('\n').filter(l => l.trim());
    let subject = '', body = [];
    for (const l of lines) {
        if (l.toUpperCase().replace(/\*/g, '').trim().startsWith('SUBJECT:')) {
            subject = l.replace(/\**/g, '').replace(/^SUBJECT:\s*/i, '').trim();
        } else {
            const cleaned = cleanEmailText(l);
            if (cleaned) body.push(cleaned);
        }
    }
    document.getElementById('emailSubject').textContent = subject ? `Subject: ${subject}` : '';
    document.getElementById('emailBody').innerHTML = body.map(l => `<p>${esc(l)}</p>`).join('');
    document.getElementById('emailOutput').style.display = 'block';
    document.querySelectorAll('.vtab').forEach(t => t.classList.toggle('active', parseInt(t.dataset.v) === idx));

    const bodyText = body.join('\n\n');
    const es = encodeURIComponent(subject), eb = encodeURIComponent(bodyText);
    const toEmail = document.getElementById('prospectEmail').value.trim();
    const toParam = toEmail ? `to=${encodeURIComponent(toEmail)}&` : '';

    document.getElementById('copyBtn').onclick = () => {
        navigator.clipboard.writeText((subject ? `Subject: ${subject}\n\n` : '') + bodyText).then(() => {
            const b = document.getElementById('copyBtn');
            b.textContent = '✓ Copied!';
            setTimeout(() => { b.textContent = '📋 Copy'; }, 1500);
        });
    };
    document.getElementById('gmailBtn').onclick = () => {
        chrome.tabs.create({ url: `https://mail.google.com/mail/?view=cm&fs=1&${toParam}su=${es}&body=${eb}` });
        markSent(subject, bodyText);
    };
    document.getElementById('outlookBtn').onclick = () => {
        chrome.tabs.create({ url: `https://outlook.live.com/mail/0/deeplink/compose?${toParam}subject=${es}&body=${eb}` });
        markSent(subject, bodyText);
    };
}

// ===== RESTORE CACHED EMAILS =====
async function restoreEmails() {
    return new Promise(res => {
        chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
            if (!tabs[0]?.url) return res();
            const key = 'emailCache_' + tabs[0].url;
            chrome.storage.local.get(key, r => {
                const cached = r[key];
                if (!cached?.versions?.length) return res();
                if (Date.now() - cached.time > 3600000) return res();
                emailVersions = cached.versions;
                showVersion(0);
                res();
            });
        });
    });
}

// ===== DASHBOARD SYNC =====
async function syncToDashboard(goal) {
    const s = await getSettings();
    const dashUrl = s?.dashboardUrl;
    if (!dashUrl) return;

    const parsed = emailVersions.map((email, i) => {
        const lines = email.split('\n').filter(l => l.trim());
        let subject = '', body = [];
        for (const l of lines) {
            if (l.toUpperCase().replace(/\*/g, '').trim().startsWith('SUBJECT:'))
                subject = l.replace(/\**/g, '').replace(/^SUBJECT:\s*/i, '').trim();
            else { const c = cleanEmailText(l); if (c) body.push(c); }
        }
        return { subject, body: body.join('\n\n'), goal, status: 'draft' };
    });

    try {
        await fetch(dashUrl.replace(/\/$/, '') + '/api/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                emails: parsed,
                prospect: {
                    name: document.getElementById('prospectName').value,
                    company: document.getElementById('targetCompany').value,
                    email: document.getElementById('prospectEmail').value,
                    website: document.getElementById('prospectWebsite').value,
                    industry: ''
                }
            })
        });
        document.getElementById('syncStatus').textContent = '✓ Synced to dashboard';
    } catch (e) {
        console.log('Dashboard sync failed (offline or not configured):', e.message);
    }
}

// ===== LOCAL HISTORY =====
function saveGeneratedEmails() {
    const versions = emailVersions.map(email => {
        const lines = email.split('\n').filter(l => l.trim());
        let subject = '', body = [];
        for (const l of lines) {
            if (l.toUpperCase().replace(/\*/g, '').trim().startsWith('SUBJECT:'))
                subject = l.replace(/\**/g, '').replace(/^SUBJECT:\s*/i, '').trim();
            else { const c = cleanEmailText(l); if (c) body.push(c); }
        }
        return { subject, body: body.join('\n\n') };
    });

    chrome.storage.local.get('outreachHistory', r => {
        const h = r.outreachHistory || [];
        h.unshift({
            id: Date.now(),
            name: document.getElementById('prospectName').value,
            company: document.getElementById('targetCompany').value,
            email: document.getElementById('prospectEmail').value,
            versions,
            sentVersion: null,
            date: new Date().toISOString(),
            goal: document.querySelector('input[name="goal"]:checked')?.value || ''
        });
        chrome.storage.local.set({ outreachHistory: h.slice(0, 100) });
    });
}

function markSent(subject, bodyText) {
    chrome.storage.local.get('outreachHistory', r => {
        const h = r.outreachHistory || [];
        if (h.length > 0 && !h[0].sentVersion) {
            h[0].sentVersion = currentVersion + 1;
        }
        chrome.storage.local.set({ outreachHistory: h });
    });
}

function renderHistory() {
    chrome.storage.local.get('outreachHistory', r => {
        const h = r.outreachHistory || [];
        const list = document.getElementById('historyList');
        const clr = document.getElementById('clearHistoryBtn');
        if (!h.length) {
            list.innerHTML = '<div class="empty-state">No emails generated yet.</div>';
            clr.style.display = 'none'; return;
        }
        clr.style.display = 'block';
        list.innerHTML = h.map((item, i) => {
            const sent = item.sentVersion ? `<span class="hi-sent">✓ Sent V${item.sentVersion}</span>` : '<span class="hi-draft">Draft</span>';
            return `
            <details class="history-item" data-idx="${i}">
                <summary class="hi-summary">
                    <div class="hi-left">
                        <span class="hi-name">${esc(item.name || item.company || 'No name')}</span>
                        <span class="hi-company">${esc(item.company || '')}</span>
                    </div>
                    <div class="hi-right">
                        ${sent}
                        <span class="hi-date">${formatDate(item.date)}</span>
                        <button class="hi-delete" data-delidx="${i}" title="Delete">✕</button>
                    </div>
                </summary>
                <div class="hi-body">
                    ${item.email ? `<div class="hi-email">📧 ${esc(item.email)}</div>` : ''}
                    <div class="hi-goal">🎯 ${esc(item.goal || 'No goal')}</div>
                    <div class="hi-versions">
                        ${(item.versions || []).map((v, vi) => `
                            <div class="hi-version">
                                <div class="hi-vlabel">Version ${vi + 1}${item.sentVersion === vi + 1 ? ' ✓ Sent' : ''}</div>
                                <div class="hi-vsubject">${esc(v.subject || 'No subject')}</div>
                                <div class="hi-vbody">${esc(v.body || '').substring(0, 200)}${(v.body || '').length > 200 ? '...' : ''}</div>
                                <div class="hi-vactions">
                                    <button class="btn-sm hi-copy-btn" data-hi="${i}" data-vi="${vi}">📋 Copy</button>
                                    <button class="btn-sm hi-gmail-btn" data-hi="${i}" data-vi="${vi}">Gmail</button>
                                    <button class="btn-sm hi-outlook-btn" data-hi="${i}" data-vi="${vi}">Outlook</button>
                                </div>
                            </div>
                        `).join('')}
                    </div>
                </div>
            </details>`;
        }).join('');

        // Wire up buttons
        list.querySelectorAll('.hi-copy-btn').forEach(btn => {
            btn.addEventListener('click', e => {
                e.stopPropagation();
                const hi = parseInt(btn.dataset.hi), vi = parseInt(btn.dataset.vi);
                const item = h[hi]; if (!item?.versions?.[vi]) return;
                const v = item.versions[vi];
                navigator.clipboard.writeText(`Subject: ${v.subject}\n\n${v.body}`).then(() => {
                    btn.textContent = '✓ Copied!';
                    setTimeout(() => { btn.textContent = '📋 Copy'; }, 1500);
                });
            });
        });

        list.querySelectorAll('.hi-gmail-btn').forEach(btn => {
            btn.addEventListener('click', e => {
                e.stopPropagation();
                const hi = parseInt(btn.dataset.hi), vi = parseInt(btn.dataset.vi);
                const item = h[hi]; if (!item?.versions?.[vi]) return;
                const v = item.versions[vi];
                const to = item.email ? `to=${encodeURIComponent(item.email)}&` : '';
                chrome.tabs.create({ url: `https://mail.google.com/mail/?view=cm&fs=1&${to}su=${encodeURIComponent(v.subject)}&body=${encodeURIComponent(v.body)}` });
            });
        });

        list.querySelectorAll('.hi-outlook-btn').forEach(btn => {
            btn.addEventListener('click', e => {
                e.stopPropagation();
                const hi = parseInt(btn.dataset.hi), vi = parseInt(btn.dataset.vi);
                const item = h[hi]; if (!item?.versions?.[vi]) return;
                const v = item.versions[vi];
                const to = item.email ? `to=${encodeURIComponent(item.email)}&` : '';
                chrome.tabs.create({ url: `https://outlook.live.com/mail/0/deeplink/compose?${to}subject=${encodeURIComponent(v.subject)}&body=${encodeURIComponent(v.body)}` });
            });
        });

        list.querySelectorAll('.hi-delete').forEach(btn => {
            btn.addEventListener('click', e => {
                e.stopPropagation();
                e.preventDefault();
                const idx = parseInt(btn.dataset.delidx);
                chrome.storage.local.get('outreachHistory', r => {
                    const hist = r.outreachHistory || [];
                    hist.splice(idx, 1);
                    chrome.storage.local.set({ outreachHistory: hist }, () => renderHistory());
                });
            });
        });
    });
}

function formatDate(d) {
    const dt = new Date(d), now = new Date(), diff = now - dt;
    if (diff < 60000) return 'Just now';
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
    return dt.toLocaleDateString();
}

function clearHistory() {
    if (confirm('Clear all outreach history?')) {
        chrome.storage.local.set({ outreachHistory: [] }, () => renderHistory());
    }
}

function exportCSV() {
    chrome.storage.local.get('outreachHistory', r => {
        const h = r.outreachHistory || [];
        if (!h.length) return alert('No history to export.');
        const rows = [['Name', 'Company', 'Email', 'Date', 'Goal', 'Status', 'V1 Subject', 'V1 Body', 'V2 Subject', 'V2 Body', 'V3 Subject', 'V3 Body']];
        h.forEach(i => {
            const v = i.versions || [];
            rows.push([
                i.name, i.company, i.email, new Date(i.date).toLocaleString(), i.goal,
                i.sentVersion ? `Sent V${i.sentVersion}` : 'Draft',
                v[0]?.subject || '', v[0]?.body?.replace(/\n/g, ' ') || '',
                v[1]?.subject || '', v[1]?.body?.replace(/\n/g, ' ') || '',
                v[2]?.subject || '', v[2]?.body?.replace(/\n/g, ' ') || ''
            ]);
        });
        const csv = rows.map(r => r.map(c => `"${(c || '').replace(/"/g, '""')}"`).join(',')).join('\n');
        const blob = new Blob([csv], { type: 'text/csv' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = 'prospect-ai-history.csv'; a.click();
    });
}

// ===== SETTINGS =====
function saveSettings(e) {
    if (e?.preventDefault) e.preventDefault();
    const s = {
        businessName: document.getElementById('businessName').value,
        yourName: document.getElementById('yourName').value,
        yourRole: document.getElementById('yourRole').value,
        websiteUrl: document.getElementById('websiteUrl').value,
        businessDescription: document.getElementById('businessDescription').value,
        uniqueValue: document.getElementById('uniqueValue').value,
        aiProvider: document.getElementById('aiProvider').value,
        apiKey: document.getElementById('apiKey').value,
        dashboardUrl: document.getElementById('dashboardUrl').value.trim()
    };
    chrome.storage.local.set({ outreachSettings: s }, () => {
        const m = document.getElementById('saveMsg');
        m.textContent = '✓ Saved!'; m.style.display = 'block';
        updateHint();
        m.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(() => { m.style.display = 'none'; }, 2500);
    });
}

function loadSettings() {
    chrome.storage.local.get('outreachSettings', r => {
        const s = r.outreachSettings; if (!s) return;
        ['businessName', 'yourName', 'yourRole', 'websiteUrl', 'businessDescription', 'uniqueValue', 'aiProvider', 'apiKey', 'dashboardUrl'].forEach(k => {
            if (s[k] && document.getElementById(k)) document.getElementById(k).value = s[k];
        });
        toggleProvider(); updateHint();
    });
}

function getSettings() {
    return new Promise(res => chrome.storage.local.get('outreachSettings', r => res(r.outreachSettings || null)));
}

function updateHint() {
    chrome.storage.local.get('outreachSettings', r => {
        const s = r.outreachSettings, hint = document.getElementById('genHint');
        const ai = s?.aiProvider && s.aiProvider !== 'none' && s?.apiKey?.length > 5;
        const names = { claude: 'Claude', openai: 'ChatGPT', gemini: 'Gemini' };
        hint.textContent = ai ? `🤖 ${names[s.aiProvider]} active — premium quality` : '⚡ Smart templates • Add AI in Settings for premium quality';
        hint.className = ai ? 'hint ai-active' : 'hint';
    });
}

// ===== UTILS =====
function showErr(msg) {
    const el = document.getElementById('error');
    el.textContent = msg; el.style.display = 'block';
    setTimeout(() => { el.style.display = 'none'; }, 5000);
}

function esc(t) {
    const m = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
    return t.replace(/[&<>"']/g, c => m[c]);
}
