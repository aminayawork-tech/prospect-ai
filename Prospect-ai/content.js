chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'scrapeCurrentPage') {
        try { sendResponse({ success: true, data: extractPageInfo() }); }
        catch (e) { sendResponse({ success: false, error: e.message }); }
    }
    return true;
});

function extractPageInfo() {
    const data = {
        url: window.location.href,
        domain: window.location.hostname.replace('www.', ''),
        companyName: '',
        meta: {},
        headings: [],
        paragraphs: [],
        services: [],
        leadership: [],
        teamMembers: [],
        missionStatements: [],
        stats: [],
        contactInfo: { emails: [], phones: [] },
        socialLinks: {},
        keyPhrases: [],
        heroText: '',
        aboutLink: null
    };

    // Meta
    const gm = n => document.querySelector(`meta[name="${n}"],meta[property="${n}"],meta[property="og:${n}"]`)?.getAttribute('content') || '';
    data.meta = { title: document.title, description: gm('description'), ogDescription: gm('og:description'), ogSiteName: gm('og:site_name') };
    data.companyName = data.meta.ogSiteName || document.title.split(/[|\-–—]/)[0].trim().substring(0, 40);

    // Hero
    const h1 = document.querySelector('h1');
    if (h1) {
        data.heroText = h1.textContent.trim();
        let sib = h1.nextElementSibling || h1.parentElement?.nextElementSibling;
        if (sib) { const t = sib.textContent.trim(); if (t.length > 20 && t.length < 300) data.heroText += ' — ' + t; }
    }

    // Headings
    document.querySelectorAll('h1,h2,h3').forEach((h, i) => {
        if (i < 15) { const t = h.textContent.trim(); if (t.length > 2 && t.length < 200) data.headings.push({ tag: h.tagName, text: t }); }
    });

    // Paragraphs — ALL p tags
    document.querySelectorAll('p').forEach(p => {
        const t = p.textContent.trim();
        if (t.length > 25 && t.length < 500) data.paragraphs.push(t);
    });

    // If few paragraphs, grab text divs
    if (data.paragraphs.length < 3) {
        document.querySelectorAll('div, li, span, blockquote').forEach(el => {
            if (el.children.length > 3) return;
            const t = el.textContent.trim();
            if (t.length > 40 && t.length < 500 && !data.paragraphs.includes(t)) data.paragraphs.push(t);
        });
    }

    // Services
    ['service', 'product', 'feature', 'solution', 'offering'].forEach(cls => {
        document.querySelectorAll(`[class*="${cls}"] h3,[class*="${cls}"] h4`).forEach(el => {
            const t = el.textContent.trim();
            if (t.length > 2 && t.length < 100 && !data.services.includes(t)) data.services.push(t);
        });
    });

    // Leadership
    const body = document.body?.innerText || '';
    [
        /([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})\s*[,\-–|]\s*(?:CEO|CTO|Founder|Co-?Founder|President|Director|Owner)/gi,
        /(?:founded by|CEO|CTO)[:\s]+\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})/gi
    ].forEach(p => { let m; while ((m = p.exec(body)) !== null) { const n = m[1].trim(); if (n.length > 3 && n.includes(' ')) data.leadership.push({ name: n, role: '' }); } });

    // Mission
    [
        /(?:our mission|we believe|our vision)[:\s]+([^.!?]+[.!?])/gi,
        /(?:we help|we enable|we empower|we specialize in|we provide|we offer)\s+[^.!?]+[.!?]/gi
    ].forEach(p => { let m; while ((m = p.exec(body)) !== null) { const ph = (m[1] || m[0]).trim(); if (ph.length > 15 && ph.length < 300) data.missionStatements.push(ph); } });

    // Stats
    [/(?:founded|established|since)\s+(?:in\s+)?(\d{4})/gi, /(\d+)\+?\s+(?:employees|team|people|staff)/gi]
        .forEach(p => { let m; while ((m = p.exec(body)) !== null) data.stats.push(m[0].trim()); });

    // Contact
    const emails = (body.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [])
        .filter(e => !/(example|sentry|webpack|wix)/i.test(e));
    data.contactInfo.emails = [...new Set(emails)].slice(0, 3);
    document.querySelectorAll('a[href^="mailto:"]').forEach(a => {
        const e = a.href.replace('mailto:', '').split('?')[0];
        if (!data.contactInfo.emails.includes(e)) data.contactInfo.emails.unshift(e);
    });
    data.contactInfo.phones = [...new Set(body.match(/(?:\+?1[-.\s]?)?\(?[0-9]{3}\)?[-.\s]?[0-9]{3}[-.\s]?[0-9]{4}/g) || [])].slice(0, 2);

    // Social
    const sp = { linkedin: /linkedin\.com/, twitter: /(?:twitter|x)\.com/, facebook: /facebook\.com/, instagram: /instagram\.com/ };
    document.querySelectorAll('a[href]').forEach(a => { for (const [k, v] of Object.entries(sp)) if (v.test(a.href) && !data.socialLinks[k]) data.socialLinks[k] = a.href; });

    // Key phrases
    ['[class*="hero"] h1', '[class*="hero"] p', '[class*="banner"] h1', 'main > section:first-child h1'].forEach(s => {
        const el = document.querySelector(s);
        if (el) { const t = el.textContent.trim(); if (t.length > 10 && t.length < 200) data.keyPhrases.push(t); }
    });

    // About link
    for (const a of document.querySelectorAll('a[href]')) {
        const t = a.textContent.toLowerCase().trim(), h = a.getAttribute('href') || '';
        if (t.includes('about') || t === 'who we are' || t === 'our story' ||
            /\/(about|about-us|who-we-are|our-story|company)\/?$/i.test(h)) {
            try { data.aboutLink = new URL(h, window.location.href).href; break; } catch (e) {}
        }
    }

    return data;
}
