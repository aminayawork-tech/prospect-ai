// ============================================
// BACKGROUND SERVICE WORKER v4.1
// ============================================
// NO offscreen document — parses HTML with regex in service worker
// This avoids the chrome.runtime.sendMessage conflict entirely

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'fetchAndParsePage') {
        fetchAndParsePage(request.url)
            .then(data => sendResponse({ success: true, data }))
            .catch(err => sendResponse({ success: false, error: err.message }));
        return true;
    }
    if (request.action === 'scanMyWebsite') {
        scanMyWebsite(request.url)
            .then(data => sendResponse({ success: true, data }))
            .catch(err => sendResponse({ success: false, error: err.message }));
        return true;
    }
    if (request.action === 'generateEmail') {
        handleEmailGeneration(request.payload)
            .then(email => sendResponse({ success: true, email }))
            .catch(err => sendResponse({ success: false, error: err.message }));
        return true;
    }
});


// ============================================
// FETCH + PARSE (regex-based, no DOMParser)
// ============================================
async function fetchAndParsePage(url) {
    try {
        console.log('[BG] Fetching:', url);
        const r = await fetch(url, {
            headers: { 'Accept': 'text/html,application/xhtml+xml' },
            redirect: 'follow',
            signal: AbortSignal.timeout(12000)
        });
        if (!r.ok) { console.log('[BG] Not OK:', r.status); return null; }
        const html = await r.text();
        console.log('[BG] Got HTML, length:', html.length);
        return parseHTMLWithRegex(html, url);
    } catch (e) {
        console.log('[BG] Fetch error:', url, e.message);
        return null;
    }
}

// Parse HTML using regex — works in service workers
function parseHTMLWithRegex(html, sourceUrl) {
    // Strip scripts, styles, comments
    let clean = html
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<svg[\s\S]*?<\/svg>/gi, '');

    const data = {
        companyName: '', description: '', heroText: '',
        headings: [], paragraphs: [], services: [],
        teamMembers: [], missionStatements: [], stats: [],
        contactInfo: { emails: [], phones: [] },
        socialLinks: {}, aboutLink: null
    };

    // === COMPANY NAME ===
    data.companyName =
        getMetaContent(html, 'og:site_name') ||
        getMetaContent(html, 'application-name') ||
        getSchemaName(html) ||
        getTitleName(html) || '';

    // === DESCRIPTION ===
    data.description = getMetaContent(html, 'description') || getMetaContent(html, 'og:description') || '';

    // === HEADINGS ===
    const headingRegex = /<h([1-4])[^>]*>([\s\S]*?)<\/h\1>/gi;
    let hMatch;
    while ((hMatch = headingRegex.exec(clean)) !== null) {
        const text = stripTags(hMatch[2]).trim();
        if (text.length > 2 && text.length < 200) {
            data.headings.push({ tag: 'H' + hMatch[1], text });
        }
        if (data.headings.length >= 20) break;
    }

    // Hero = first H1
    if (data.headings.length > 0 && data.headings[0].tag === 'H1') {
        data.heroText = data.headings[0].text;
    }

    // === PARAGRAPHS ===
    const pRegex = /<p[^>]*>([\s\S]*?)<\/p>/gi;
    let pMatch;
    while ((pMatch = pRegex.exec(clean)) !== null) {
        const text = stripTags(pMatch[1]).trim();
        if (text.length > 25 && text.length < 600 && !isBoilerplate(text)) {
            data.paragraphs.push(text);
        }
        if (data.paragraphs.length >= 20) break;
    }

    // === LIST ITEMS (for services) ===
    const liRegex = /<li[^>]*>([\s\S]*?)<\/li>/gi;
    const listItems = [];
    let liMatch;
    while ((liMatch = liRegex.exec(clean)) !== null) {
        const text = stripTags(liMatch[1]).trim();
        if (text.length > 3 && text.length < 100) listItems.push(text);
        if (listItems.length >= 30) break;
    }

    // === SERVICES ===
    // Check if any heading mentions services
    data.headings.forEach(h => {
        if (/service|what we|offering|solution|product|expertise|capabilit|we do/i.test(h.text)) {
            // Grab nearby list items as services
            if (listItems.length > 0 && listItems.length <= 12) {
                data.services = listItems.slice(0, 8);
            }
        }
    });

    // === BODY TEXT (for regex patterns) ===
    const bodyText = stripTags(clean);

    // === TEAM MEMBERS ===
    const namePatterns = [
        /(?:founded by|co-?founded by|founder[:\s]+)\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})/g,
        /([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})\s*[,\-–|]\s*(?:CEO|CTO|COO|CFO|CMO|Founder|Co-?Founder|President|Director|VP|Owner)/g,
        /(?:CEO|CTO|COO|CFO|President|Director)[:\s,]+\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})/g
    ];
    namePatterns.forEach(p => {
        let m;
        while ((m = p.exec(bodyText)) !== null) {
            const name = m[1].trim();
            if (name.length > 3 && name.length < 50 && name.includes(' ') &&
                !data.teamMembers.find(t => t.name === name) && !isCommon(name))
                data.teamMembers.push({ name, role: '' });
        }
    });

    // === MISSION STATEMENTS ===
    [
        /(?:our mission is|our mission:)\s*([^.!?]+[.!?])/gi,
        /(?:we believe)\s+([^.!?]+[.!?])/gi,
        /(?:our vision is|our vision:)\s*([^.!?]+[.!?])/gi,
        /(?:we help|we enable|we empower|we provide|we offer|we specialize in)\s+([^.!?]+[.!?])/gi,
        /(?:dedicated to|committed to|passionate about)\s+([^.!?]+[.!?])/gi
    ].forEach(p => {
        let m;
        while ((m = p.exec(bodyText)) !== null) {
            const phrase = (m[1] || m[0]).trim();
            if (phrase.length > 15 && phrase.length < 300 && !data.missionStatements.includes(phrase))
                data.missionStatements.push(phrase);
        }
    });

    // === STATS ===
    [
        /(?:founded|established|since)\s+(?:in\s+)?(\d{4})/gi,
        /(\d+)\+?\s+(?:employees|team members|people|staff)/gi,
        /(?:over|more than)\s+(\d[\d,]*)\s+(?:customers|clients|users|companies)/gi
    ].forEach(p => {
        let m;
        while ((m = p.exec(bodyText)) !== null) {
            const s = m[0].trim();
            if (!data.stats.includes(s)) data.stats.push(s);
        }
    });

    // === EMAILS ===
    const emails = (bodyText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [])
        .filter(e => !/(example|sentry|webpack|wix|@2x|\.png|\.jpg)/i.test(e));
    data.contactInfo.emails = [...new Set(emails)].slice(0, 3);

    // Mailto links
    const mailtoRegex = /href=["']mailto:([^"'?]+)/gi;
    let mailMatch;
    while ((mailMatch = mailtoRegex.exec(html)) !== null) {
        const email = mailMatch[1];
        if (!data.contactInfo.emails.includes(email)) data.contactInfo.emails.unshift(email);
    }

    // === PHONES ===
    const phones = bodyText.match(/(?:\+?1[-.\s]?)?\(?[0-9]{3}\)?[-.\s]?[0-9]{3}[-.\s]?[0-9]{4}/g) || [];
    data.contactInfo.phones = [...new Set(phones)].slice(0, 2);

    // === SOCIAL LINKS ===
    const linkRegex = /href=["'](https?:\/\/[^"']+)["']/gi;
    let linkMatch;
    const socialPatterns = {
        linkedin: /linkedin\.com\/(?:company|in)\//,
        twitter: /(?:twitter|x)\.com\//,
        facebook: /facebook\.com\//,
        instagram: /instagram\.com\//,
        youtube: /youtube\.com\//
    };
    while ((linkMatch = linkRegex.exec(html)) !== null) {
        const href = linkMatch[1];
        for (const [platform, pattern] of Object.entries(socialPatterns)) {
            if (pattern.test(href) && !data.socialLinks[platform]) {
                data.socialLinks[platform] = href;
            }
        }
    }

    // === ABOUT LINK ===
    const aboutLinkRegex = /href=["']([^"']*(?:about|about-us|who-we-are|our-story|company)[^"']*)["'][^>]*>([^<]*)/gi;
    let aboutMatch;
    while ((aboutMatch = aboutLinkRegex.exec(html)) !== null) {
        const href = aboutMatch[1];
        const text = aboutMatch[2].toLowerCase().trim();
        if (text.includes('about') || text.includes('who we') || text.includes('our story') || text.includes('company') ||
            /\/(about|about-us|who-we-are|our-story|company)\/?$/i.test(href)) {
            try {
                data.aboutLink = new URL(href, sourceUrl).href;
                break;
            } catch (e) {}
        }
    }

    console.log('[BG] Parsed:', {
        name: data.companyName,
        desc: data.description.substring(0, 50),
        paragraphs: data.paragraphs.length,
        headings: data.headings.length,
        mission: data.missionStatements.length,
        about: data.aboutLink
    });

    return data;
}


// === HELPERS ===
function stripTags(html) {
    return (html || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#039;/g, "'")
        .replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

function getMetaContent(html, name) {
    // Match both name="X" and property="X" and property="og:X"
    const patterns = [
        new RegExp(`<meta[^>]*(?:name|property)=["'](?:og:)?${name}["'][^>]*content=["']([^"']*)["']`, 'i'),
        new RegExp(`<meta[^>]*content=["']([^"']*)["'][^>]*(?:name|property)=["'](?:og:)?${name}["']`, 'i')
    ];
    for (const p of patterns) {
        const m = html.match(p);
        if (m?.[1]) return m[1];
    }
    return '';
}

function getSchemaName(html) {
    const schemaRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let m;
    while ((m = schemaRegex.exec(html)) !== null) {
        try {
            const json = JSON.parse(m[1]);
            const items = Array.isArray(json) ? json : [json];
            for (const item of items) {
                if (item['@type'] === 'Organization' && item.name) return item.name;
                if (item['@graph']) {
                    for (const g of item['@graph']) {
                        if (g['@type'] === 'Organization' && g.name) return g.name;
                    }
                }
            }
        } catch (e) {}
    }
    return '';
}

function getTitleName(html) {
    const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (m?.[1]) {
        const title = stripTags(m[1]).split(/[|\-–—]/)[0].trim();
        return title.length > 1 && title.length < 40 ? title : '';
    }
    return '';
}

function isBoilerplate(text) {
    const l = text.toLowerCase();
    return ['cookie', 'privacy policy', 'terms of service', 'all rights reserved', 'copyright',
        'sign up', 'log in', 'subscribe', 'newsletter', 'gdpr', 'skip to content',
        'toggle navigation', 'accept all'].some(b => l.includes(b));
}

function isCommon(name) {
    return ['the company', 'our team', 'read more', 'learn more', 'click here',
        'get started', 'contact us', 'about us'].includes(name.toLowerCase());
}


// ============================================
// SCAN YOUR WEBSITE
// ============================================
async function scanMyWebsite(websiteUrl) {
    let url = websiteUrl.trim();
    if (!url.startsWith('http')) url = 'https://' + url;
    url = url.replace(/\/+$/, '');

    const result = { businessName: '', businessDescription: '', uniqueValue: '', services: [], mission: '', foundedInfo: '', teamInfo: [], contactEmail: '', phone: '', socialLinks: {} };

    console.log('[ScanSite] Homepage:', url);
    const hp = await fetchAndParsePage(url);
    if (hp) {
        result.businessName = hp.companyName || '';
        result.services = hp.services || [];
        result.socialLinks = hp.socialLinks || {};
        if (hp.contactInfo?.emails?.length) result.contactEmail = hp.contactInfo.emails[0];
        if (hp.contactInfo?.phones?.length) result.phone = hp.contactInfo.phones[0];
        if (hp.heroText) result.uniqueValue = hp.heroText;
        if (hp.description) result.businessDescription = hp.description;
    }

    console.log('[ScanSite] Finding About page...');
    const about = await findAboutPage(url, hp?.aboutLink);
    if (about) {
        console.log('[ScanSite] About found! Paragraphs:', about.paragraphs.length);
        if (about.paragraphs?.length) result.businessDescription = about.paragraphs.slice(0, 3).join(' ');
        if (about.missionStatements?.length) result.mission = about.missionStatements[0];
        if (!result.uniqueValue) result.uniqueValue = about.missionStatements?.[0] || about.paragraphs?.[0] || '';
        if (about.teamMembers?.length) result.teamInfo = about.teamMembers;
        if (about.stats?.length) result.foundedInfo = about.stats.join('. ');
        if (about.services?.length && !result.services.length) result.services = about.services;
    } else {
        if (hp?.paragraphs?.length && !result.businessDescription) result.businessDescription = hp.paragraphs.slice(0, 3).join(' ');
        if (hp?.missionStatements?.length && !result.mission) result.mission = hp.missionStatements[0];
        if (!result.uniqueValue && hp?.paragraphs?.[0]) result.uniqueValue = hp.paragraphs[0];
    }

    if (!result.businessName) {
        try { result.businessName = new URL(url).hostname.replace('www.', '').split('.')[0].replace(/^./, c => c.toUpperCase()); } catch (e) {}
    }

    return result;
}

async function findAboutPage(baseUrl, link) {
    const urls = [];
    if (link) urls.push(link);
    ['/about', '/about-us', '/about/', '/about-us/', '/who-we-are', '/our-story', '/company', '/pages/about'].forEach(p => {
        const f = baseUrl + p;
        if (!urls.includes(f)) urls.push(f);
    });
    for (const u of urls) {
        try {
            console.log('[About] Trying:', u);
            const d = await fetchAndParsePage(u);
            if (d?.paragraphs?.length >= 1) { console.log('[About] HIT'); return d; }
        } catch (e) {}
    }
    return null;
}


// ============================================
// EMAIL GENERATION — 3 VERSIONS
// ============================================
async function handleEmailGeneration(payload) {
    const { aiProvider, apiKey, senderInfo, prospectInfo, goal } = payload;

    if (apiKey && apiKey.trim().length > 10 && aiProvider && aiProvider !== 'none') {
        // AI: generate 3 versions
        const versions = [];
        for (let i = 0; i < 3; i++) {
            versions.push(await generateWithAI(aiProvider, apiKey, senderInfo, prospectInfo, goal, i));
        }
        return JSON.stringify(versions);
    }

    // Local: generate 3 different versions
    const versions = [
        generateLocally(senderInfo, prospectInfo, goal, 0),
        generateLocally(senderInfo, prospectInfo, goal, 1),
        generateLocally(senderInfo, prospectInfo, goal, 2)
    ];
    return JSON.stringify(versions);
}


// ============================================
// LOCAL TEMPLATES — 3 VARIATIONS
// ============================================
function generateLocally(sender, prospect, goal, variant) {
    const firstName = (prospect.prospectName || '').split(' ')[0] || 'there';
    const company = prospect.companyName || 'your company';
    const senderName = sender.yourName || 'Me';
    const signoff = sender.yourRole ? `${senderName}\n${sender.yourRole}${sender.businessName ? ', ' + sender.businessName : ''}` : senderName;

    // Clean service name (just first one, clean)
    const cleanService = prospect.services ? prospect.services.split(',')[0].trim() : '';
    // Only use mission/description if it's a clean, complete sentence
    const hasMission = prospect.mission && prospect.mission.length > 15 && /[.!?]$/.test(prospect.mission.trim());
    const hasCleanDesc = prospect.description && prospect.description.length > 20 && /[.!?]$/.test(prospect.description.trim().split('.')[0] + '.');

    // === 3 DIFFERENT ATTENTION OPENINGS ===
    const attentions = [
        // V1: Compliment their company directly
        cleanService
            ? `Love what ${company} is doing in ${cleanService.toLowerCase()} — it's clear you really know this space.`
            : `Love what ${company} is building — your approach really stands out.`,
        // V2: Reference their industry/space
        prospect.industry
            ? `${company} is doing something different in the ${prospect.industry.toLowerCase()} space, and that's hard to pull off.`
            : `Came across ${company} and was impressed by the quality of what you're putting out there.`,
        // V3: Simple, direct, human
        `Been checking out ${company} — you're clearly doing something right.`
    ];

    // === 3 DIFFERENT INTEREST BRIDGES (highlight YOUR services + value) ===
    const senderDesc = safeSentence(sender.businessDescription, 100) || '';
    const senderValue = safeSentence(sender.uniqueValue, 80) || '';
    const bizName = sender.businessName || 'our team';

    const interests = [
        // V1: Lead with what you do + value prop
        senderDesc
            ? `${senderDesc}${senderValue ? ' ' + senderValue : ''}`
            : senderValue
                ? `At ${bizName}, ${senderValue.charAt(0).toLowerCase() + senderValue.slice(1)}`
                : `At ${bizName}, we help companies like ${company} get results faster.`,
        // V2: Lead with your business name + what you offer
        senderValue
            ? `At ${bizName}, ${senderValue.charAt(0).toLowerCase() + senderValue.slice(1)}`
            : senderDesc
                ? `Here's why I'm reaching out — ${senderDesc.charAt(0).toLowerCase() + senderDesc.slice(1)}`
                : `${bizName} works with companies in your space to drive real results.`,
        // V3: "Reason I'm reaching out" framing
        senderDesc
            ? `Reason I'm reaching out: ${senderDesc.charAt(0).toLowerCase() + senderDesc.slice(1)}`
            : senderValue
                ? `Quick context — ${senderValue.charAt(0).toLowerCase() + senderValue.slice(1)}`
                : `I run ${bizName} — we specialize in helping companies like ${company} level up.`
    ];

    // === GOAL-SPECIFIC (desire + action + ps) ===
    const goalVariants = {
        'Book a meeting/demo call': [
            { desire: 'I have a couple ideas that could move the needle for you.', action: 'Would a 15-minute call this week make sense?', ps: 'P.S. — No sales pitch, just an honest conversation.' },
            { desire: `I think there's a real opportunity for ${company} here.`, action: 'Open to a quick chat? Happy to work around your schedule.', ps: 'P.S. — Happy to share a case study beforehand if helpful.' },
            { desire: 'I genuinely think this could save you time and money.', action: 'Worth 15 minutes to explore?', ps: sender.uniqueValue ? `P.S. — ${safeSentence(sender.uniqueValue, 60)}` : 'P.S. — Totally understand if the timing is off.' }
        ],
        'Explore a partnership or collaboration': [
            { desire: 'I see real synergy between our companies — could be a win-win.', action: 'Worth a quick conversation to explore?', ps: 'P.S. — Could generate warm intros on both sides.' },
            { desire: `I think ${company} and ${sender.businessName || 'our team'} could do something great together.`, action: 'Interested in exploring this?', ps: 'P.S. — Even a 10-minute call could tell us a lot.' },
            { desire: 'A partnership here could open doors for both of us.', action: 'Would you be open to a quick brainstorm?', ps: 'P.S. — No commitment, just seeing if there\'s a fit.' }
        ],
        'Sell a product or service': [
            { desire: 'Companies like yours typically see results within the first few weeks.', action: 'Mind if I send over a quick case study?', ps: 'P.S. — Free to try, zero commitment.' },
            { desire: `I think this could be a game-changer for ${company}.`, action: 'Can I show you how it works in under 5 minutes?', ps: 'P.S. — We offer a free trial so there\'s no risk.' },
            { desire: 'The ROI on this tends to speak for itself.', action: 'Interested in seeing a quick demo?', ps: 'P.S. — I\'ll keep this as my only follow-up unless you want more.' }
        ],
        'Get introduced to the right person': [
            { desire: 'I\'d love to connect with the right person on your team.', action: `Could you point me in the right direction at ${company}?`, ps: 'P.S. — Totally understand if the timing isn\'t right.' },
            { desire: 'I think we could add real value to your team.', action: 'Who would be the best person to chat with about this?', ps: 'P.S. — Happy to send more context via email first.' },
            { desire: 'Just want to make sure I\'m talking to the right person.', action: 'Is this something that falls under your umbrella, or should I reach out to someone else?', ps: 'P.S. — Appreciate you taking the time either way.' }
        ],
        'Get feedback on a product or idea': [
            { desire: `Your perspective from ${prospect.industry || 'your space'} would be incredibly valuable.`, action: 'Would you have 10 minutes to share your honest take?', ps: 'P.S. — Happy to return the favor anytime.' },
            { desire: 'We\'re building something new and your feedback would help shape it.', action: 'Open to a quick chat? No strings attached.', ps: 'P.S. — Your name wouldn\'t be shared publicly.' },
            { desire: 'I respect your expertise and would love your honest opinion.', action: 'Could I steal 10 minutes of your time?', ps: 'P.S. — Even a thumbs up or thumbs down would help.' }
        ]
    };
    const gvs = goalVariants[goal] || goalVariants['Book a meeting/demo call'];
    const gv = gvs[variant % gvs.length];

    // === SUBJECT LINES (different per version) ===
    const subjects = [
        [`Quick idea for ${company}`, `${firstName} — quick question`, `Thought you'd want to see this`],
        [`Worth exploring?`, `${company} + ${sender.businessName || 'us'}`, `Quick thought for you`],
        [`5 min to chat?`, `Something for ${company}`, `${firstName} — brief intro`]
    ];
    const subjectSet = subjects[variant % subjects.length];
    const subject = subjectSet[Math.floor(Math.random() * subjectSet.length)];

    return `SUBJECT: ${subject}\n\nHi ${firstName},\n\n${attentions[variant % attentions.length]}\n\n${interests[variant % interests.length]} ${gv.desire}\n\n${gv.action}\n\nBest,\n${signoff}\n\n${gv.ps}`;
}

// Get first complete sentence, max length. Returns '' if text is bad.
function safeSentence(text, maxLen) {
    if (!text || text.length < 10) return '';
    text = text.trim();
    // Find first sentence boundary
    const firstDot = text.indexOf('.');
    const firstQ = text.indexOf('?');
    const firstEx = text.indexOf('!');
    const boundaries = [firstDot, firstQ, firstEx].filter(b => b > 0);
    if (boundaries.length === 0) {
        // No sentence boundary — only use if short enough
        return text.length <= maxLen ? text : '';
    }
    const end = Math.min(...boundaries);
    const sentence = text.substring(0, end + 1).trim();
    return sentence.length <= maxLen ? sentence : '';
}

function truncSentence(text, maxLen) {
    if (!text) return '';
    text = text.trim();
    if (text.length <= maxLen) return text;
    const sub = text.substring(0, maxLen);
    const last = Math.max(sub.lastIndexOf('.'), sub.lastIndexOf('?'), sub.lastIndexOf('!'));
    if (last > maxLen * 0.4) return text.substring(0, last + 1);
    const space = sub.lastIndexOf(' ');
    return space > 0 ? text.substring(0, space) : sub;
}

async function generateWithAI(provider, apiKey, sender, prospect, goal, variantNum) {
    const prompt = `You are a world-class cold email copywriter using AIDA+PS. Write variation #${variantNum + 1} (make each version distinctly different in tone and angle).\n\n=== SENDER ===\nName: ${sender.yourName}\nRole: ${sender.yourRole || 'N/A'}\nBusiness: ${sender.businessName || 'N/A'}\nWhat We Do: ${sender.businessDescription || 'N/A'}\nValue Prop: ${sender.uniqueValue || 'N/A'}\n\n=== PROSPECT (SCRAPED) ===\nName: ${prospect.prospectName}\nCompany: ${prospect.companyName || 'Unknown'}\nWebsite: ${prospect.website || 'N/A'}\nWhat They Do: ${prospect.description || 'N/A'}\nServices: ${prospect.services || 'N/A'}\nMission: ${prospect.mission || 'N/A'}\nPeople: ${prospect.people || 'N/A'}\nHighlights: ${prospect.highlights || 'N/A'}\nIndustry: ${prospect.industry || 'N/A'}\n\n=== GOAL: ${goal} ===\n\nSUBJECT — Max 8 words, curiosity-driven.\nATTENTION (1 sentence) — Reference something SPECIFIC from their website.\nINTEREST (1-2 sentences) — Bridge their world to yours.\nDESIRE (1-2 sentences) — Paint the outcome.\nACTION (1 sentence) — Simple yes/no CTA.\nP.S. (1 sentence) — Social proof.\n\nRules: Under 100 words. Human tone. No "I hope this finds you well". Every sentence complete. Don't mix sender/prospect info. Format: "SUBJECT: [subject]" then body. Sign: ${sender.yourName}${sender.yourRole ? '\\n' + sender.yourRole + (sender.businessName ? ', ' + sender.businessName : '') : ''}\n\nWrite the email:`;

    if (provider === 'claude') return callClaude(apiKey, prompt);
    if (provider === 'openai') return callOpenAI(apiKey, prompt);
    if (provider === 'gemini') return callGemini(apiKey, prompt);
    throw new Error('Unknown AI provider');
}

async function callClaude(key, prompt) {
    const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }, body: JSON.stringify({ model: 'claude-sonnet-4-20250514', max_tokens: 1024, messages: [{ role: 'user', content: prompt }] }) });
    if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error?.message || 'Claude error'); }
    return (await r.json()).content[0].text;
}

async function callOpenAI(key, prompt) {
    const r = await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` }, body: JSON.stringify({ model: 'gpt-4o-mini', max_tokens: 1024, messages: [{ role: 'user', content: prompt }] }) });
    if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error?.message || 'OpenAI error'); }
    return (await r.json()).choices[0].message.content;
}

async function callGemini(key, prompt) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${key}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }) });
    if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error?.message || 'Gemini error'); }
    return (await r.json()).candidates[0].content.parts[0].text;
}
