/* ═══════════════════════════════════════════════════════════
   productOS Landing Page — script.js
   ═══════════════════════════════════════════════════════════ */

/* ── Global gtag Fallback Guard ──────────────────────────── */
if (typeof window.gtag !== 'function') {
    window.gtag = function () {
        (window.dataLayer = window.dataLayer || []).push(arguments);
    };
}

/* ── Canvas Particle Background ─────────────────────────── */
(function initCanvas() {
    const canvas = document.getElementById('bg-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let W, H, particles = [], animId;

    function resize() {
        W = canvas.width = window.innerWidth;
        H = canvas.height = window.innerHeight;
    }

    function createParticle() {
        return {
            x: Math.random() * W,
            y: Math.random() * H,
            vx: (Math.random() - 0.5) * 0.3,
            vy: (Math.random() - 0.5) * 0.3,
            r: Math.random() * 1.5 + 0.5,
            alpha: Math.random() * 0.5 + 0.1,
            color: Math.random() > 0.5 ? '0,212,184' : '124,58,237'
        };
    }

    function init() {
        particles = [];
        const count = Math.floor((W * H) / 15000);
        for (let i = 0; i < count; i++) particles.push(createParticle());
    }

    function drawConnections() {
        for (let i = 0; i < particles.length; i++) {
            for (let j = i + 1; j < particles.length; j++) {
                const dx = particles[i].x - particles[j].x;
                const dy = particles[i].y - particles[j].y;
                const dist = Math.sqrt(dx * dx + dy * dy);
                if (dist < 120) {
                    const opacity = (1 - dist / 120) * 0.08;
                    ctx.beginPath();
                    ctx.strokeStyle = `rgba(0,212,184,${opacity})`;
                    ctx.lineWidth = 0.5;
                    ctx.moveTo(particles[i].x, particles[i].y);
                    ctx.lineTo(particles[j].x, particles[j].y);
                    ctx.stroke();
                }
            }
        }
    }

    function loop() {
        ctx.clearRect(0, 0, W, H);

        // Draw ambient gradient orbs
        const g1 = ctx.createRadialGradient(W * 0.2, H * 0.3, 0, W * 0.2, H * 0.3, 400);
        g1.addColorStop(0, 'rgba(0,212,184,0.04)');
        g1.addColorStop(1, 'transparent');
        ctx.fillStyle = g1;
        ctx.fillRect(0, 0, W, H);

        const g2 = ctx.createRadialGradient(W * 0.8, H * 0.6, 0, W * 0.8, H * 0.6, 350);
        g2.addColorStop(0, 'rgba(124,58,237,0.05)');
        g2.addColorStop(1, 'transparent');
        ctx.fillStyle = g2;
        ctx.fillRect(0, 0, W, H);

        drawConnections();

        particles.forEach(p => {
            p.x += p.vx;
            p.y += p.vy;
            if (p.x < 0) p.x = W;
            if (p.x > W) p.x = 0;
            if (p.y < 0) p.y = H;
            if (p.y > H) p.y = 0;

            ctx.beginPath();
            ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(${p.color},${p.alpha})`;
            ctx.fill();
        });

        animId = requestAnimationFrame(loop);
    }

    resize();
    init();
    const prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) {
        const g1 = ctx.createRadialGradient(W * 0.2, H * 0.3, 0, W * 0.2, H * 0.3, 400);
        g1.addColorStop(0, 'rgba(0,212,184,0.04)');
        g1.addColorStop(1, 'transparent');
        ctx.fillStyle = g1;
        ctx.fillRect(0, 0, W, H);

        const g2 = ctx.createRadialGradient(W * 0.8, H * 0.6, 0, W * 0.8, H * 0.6, 350);
        g2.addColorStop(0, 'rgba(124,58,237,0.05)');
        g2.addColorStop(1, 'transparent');
        ctx.fillStyle = g2;
        ctx.fillRect(0, 0, W, H);
    } else {
        loop();
        window.addEventListener('resize', () => { resize(); init(); });
    }
})();

/* ── Sticky Nav ─────────────────────────────────────────── */
(function initNav() {
    const nav = document.getElementById('navbar');
    if (!nav) return;
    window.addEventListener('scroll', () => {
        nav.classList.toggle('scrolled', window.scrollY > 20);
    });
})();

/* ── Mobile Hamburger ───────────────────────────────────── */
(function initHamburger() {
    const btn = document.getElementById('nav-hamburger');
    const menu = document.getElementById('nav-mobile-menu');
    if (!btn || !menu) return;
    btn.addEventListener('click', () => {
        const isOpen = menu.classList.toggle('open');
        btn.setAttribute('aria-expanded', String(isOpen));
    });
    menu.querySelectorAll('a').forEach(a => {
        a.addEventListener('click', () => {
            menu.classList.remove('open');
            btn.setAttribute('aria-expanded', 'false');
        });
    });
})();

/* ── Scroll Reveal (Intersection Observer) ──────────────── */
(function initReveal() {
    const items = document.querySelectorAll('.reveal');
    const observer = new IntersectionObserver((entries) => {
        entries.forEach(e => {
            if (e.isIntersecting) {
                e.target.classList.add('visible');
                observer.unobserve(e.target);
            }
        });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    items.forEach(el => observer.observe(el));
})();

/* ── Animated Counters ──────────────────────────────────── */
(function initCounters() {
    const counters = document.querySelectorAll('.stat-num[data-target]');
    const observer = new IntersectionObserver((entries) => {
        entries.forEach(e => {
            if (!e.isIntersecting) return;
            const el = e.target;
            const target = parseInt(el.dataset.target, 10);
            const duration = 1800;
            const start = performance.now();
            function update(now) {
                const elapsed = now - start;
                const progress = Math.min(elapsed / duration, 1);
                const ease = 1 - Math.pow(1 - progress, 3); // ease-out-cubic
                el.textContent = Math.round(ease * target);
                if (progress < 1) requestAnimationFrame(update);
            }
            requestAnimationFrame(update);
            observer.unobserve(el);
        });
    }, { threshold: 0.5 });
    counters.forEach(c => observer.observe(c));
})();

/* ── Time Savings Bars ──────────────────────────────────── */
(function initBars() {
    const bars = document.querySelectorAll('.time-fill');
    const observer = new IntersectionObserver((entries) => {
        entries.forEach(e => {
            if (!e.isIntersecting) return;
            // width already set in CSS; just trigger reflow for transition
            const bar = e.target;
            const width = bar.style.width;
            bar.style.width = '0%';
            setTimeout(() => { bar.style.width = width; }, 100);
            observer.unobserve(bar);
        });
    }, { threshold: 0.4 });
    bars.forEach(b => observer.observe(b));
})();

/* ── Smooth scroll for anchor links ─────────────────────── */
document.querySelectorAll('a[href^="#"]').forEach(a => {
    a.addEventListener('click', e => {
        const href = a.getAttribute('href');
        if (!href || href === '#') return;
        const target = document.querySelector(href);
        if (target) {
            e.preventDefault();
            target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    });
});

/* ── Nav logo bounce on click ───────────────────────────── */
(function initLogoClick() {
    const logo = document.getElementById('nav-logo-link');
    if (!logo) return;
    logo.addEventListener('click', e => {
        const path = window.location.pathname;
        const isHome = path === '/' || path.endsWith('/index.html') || path.endsWith('/landing/');
        if (isHome) {
            e.preventDefault();
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }
    });
})();

/* ── Tilt effect on feature highlight images ─────────────── */
(function initTilt() {
    const imgs = document.querySelectorAll('.feature-highlight-visual img');
    imgs.forEach(img => {
        img.parentElement.addEventListener('mousemove', e => {
            const rect = img.parentElement.getBoundingClientRect();
            const cx = rect.left + rect.width / 2;
            const cy = rect.top + rect.height / 2;
            const dx = (e.clientX - cx) / rect.width;
            const dy = (e.clientY - cy) / rect.height;
            img.style.transform = `perspective(800px) rotateY(${dx * 5}deg) rotateX(${-dy * 5}deg) scale(1.02)`;
        });
        img.parentElement.addEventListener('mouseleave', () => {
            img.style.transform = '';
        });
    });
})();

console.log('%c🚀 productOS', 'color:#00d4b8;font-size:1.4rem;font-weight:800;');
console.log('%cResearch smarter. Own your data.', 'color:#8b949e;font-size:0.9rem;');

/**
 * FAQ Accordion Toggle
 */
function toggleFaq(element) {
    const item = element.parentElement;
    const isActive = item.classList.contains('active');
    
    // Close all other FAQ items
    document.querySelectorAll('.faq-item').forEach(faq => {
        faq.classList.remove('active');
        const btn = faq.querySelector('.faq-question');
        if (btn) btn.setAttribute('aria-expanded', 'false');
    });
    
    if (!isActive) {
        item.classList.add('active');
        element.setAttribute('aria-expanded', 'true');
    }
}

/* ── Fetch GitHub Stars ─────────────────────────────────── */
(function initGitHubStars() {
    const starCountEl = document.getElementById('gh-star-count');
    const badgeEl = document.getElementById('gh-star-badge');
    if (!starCountEl || !badgeEl) return;

    // Use a small delay to make it feel "live" after page load
    setTimeout(() => {
        fetch('https://api.github.com/repos/AIResearchFactory/productOS')
            .then(res => {
                if (!res.ok) throw new Error('Network response was not ok');
                return res.json();
            })
            .then(data => {
                if (typeof data.stargazers_count === 'number' && data.stargazers_count > 0) {
                    starCountEl.textContent = data.stargazers_count;
                    badgeEl.classList.add('visible');
                }
            })
            .catch(() => {
                // Keep star badge hidden when GitHub API is unreachable or rate-limited
            });
    }, 800);
})();

/* ── Interactive Demo Tab Switcher ─────────────────────── */
function switchDemoTab(button, targetId) {
    const tabs = document.querySelectorAll('.demo-tab');
    const panels = document.querySelectorAll('.demo-tab-panel');

    tabs.forEach(t => {
        const isTarget = t === button;
        t.classList.toggle('active', isTarget);
        t.setAttribute('aria-selected', String(isTarget));
        t.setAttribute('tabindex', isTarget ? '0' : '-1');
    });
    panels.forEach(p => {
        const isTarget = p.id === targetId;
        p.classList.toggle('active', isTarget);
        p.hidden = !isTarget;
        if (isTarget) {
            p.setAttribute('tabindex', '0');
        } else {
            p.removeAttribute('tabindex');
        }
    });
}

(function initDemoTabs() {
    const tablist = document.querySelector('.demo-tabs[role="tablist"]');
    if (!tablist) return;
    const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
    if (!tabs.length) return;

    tablist.addEventListener('keydown', e => {
        const currentIndex = tabs.indexOf(document.activeElement);
        if (currentIndex === -1) return;

        let nextIndex = null;
        if (e.key === 'ArrowRight') {
            nextIndex = (currentIndex + 1) % tabs.length;
        } else if (e.key === 'ArrowLeft') {
            nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
        } else if (e.key === 'Home') {
            nextIndex = 0;
        } else if (e.key === 'End') {
            nextIndex = tabs.length - 1;
        }
        if (nextIndex === null) return;

        e.preventDefault();
        const nextTab = tabs[nextIndex];
        nextTab.focus();
        switchDemoTab(nextTab, nextTab.dataset.target);
    });
})();

/* ── Interactive Motion Demo ────────────────────────────── */
(function initMotionDemo() {
    const section = document.getElementById('motion-demo');
    if (!section) return;

    const controlsList = section.querySelector('.motion-controls[role="tablist"]');
    const controls = Array.from(section.querySelectorAll('[data-demo-stage]'));
    const stagePanel = document.getElementById('motion-stage-tabpanel');
    const inputTitle = document.getElementById('motion-input-title');
    const inputCopy = document.getElementById('motion-input-copy');
    const brainCopy = document.getElementById('motion-brain-copy');
    const outputTitle = document.getElementById('motion-output-title');
    const outputCopy = document.getElementById('motion-output-copy');
    const previewImgs = section.querySelectorAll('.motion-preview-img');

    const stageKeys = ['prd', 'research', 'vault'];
    let currentStageIndex = 0;
    let autoPlayTimer = null;
    let progressAnimId = null;
    let progressStartTime = 0;
    const AUTO_PLAY_DURATION = 5000; // 5 seconds
    let isPaused = false;

    const stages = {
        prd: {
            inputTitle: 'Customer call transcript',
            inputCopy: 'Notes, quotes, objections, feature requests, and decisions arrive messy.',
            brainCopy: 'Project files, templates, and prior decisions stay attached to the request.',
            outputTitle: 'Draft PRD + R&D requirements',
            outputCopy: 'Ready to review, edit, and keep as local Markdown in the product workspace.'
        },
        research: {
            inputTitle: 'Competitor pages + market notes',
            inputCopy: 'Product claims, pricing signals, and positioning shifts are gathered in one run.',
            brainCopy: 'ProductOS routes the task through the right model while keeping workspace context local.',
            outputTitle: 'Comparison report + launch brief',
            outputCopy: 'A structured competitive readout lands beside the source files that shaped it.'
        },
        vault: {
            inputTitle: 'Private project memory',
            inputCopy: 'Decisions, templates, customer language, and strategy notes stay tied to the product.',
            brainCopy: 'Silent Learner and local context help the next answer start with what the team already knows.',
            outputTitle: 'Sharper AI answers over time',
            outputCopy: 'The workspace gets more useful without handing proprietary research to a hosted database.'
        }
    };

    function resetProgressBars() {
        controls.forEach(control => {
            const bar = control.querySelector('.motion-control-progress');
            if (bar) bar.style.width = '0%';
        });
    }

    function animateProgress(timestamp) {
        if (isPaused) return;
        if (!progressStartTime) progressStartTime = timestamp;
        const elapsed = timestamp - progressStartTime;
        const percent = Math.min((elapsed / AUTO_PLAY_DURATION) * 100, 100);

        const activeControl = controls[currentStageIndex];
        if (activeControl) {
            const bar = activeControl.querySelector('.motion-control-progress');
            if (bar) bar.style.width = `${percent}%`;
        }

        if (elapsed < AUTO_PLAY_DURATION) {
            progressAnimId = requestAnimationFrame(animateProgress);
        } else {
            nextStage();
        }
    }

    function startAutoPlay() {
        stopAutoPlay();
        progressStartTime = 0;
        isPaused = false;
        progressAnimId = requestAnimationFrame(animateProgress);
    }

    function stopAutoPlay() {
        if (progressAnimId) {
            cancelAnimationFrame(progressAnimId);
            progressAnimId = null;
        }
        if (autoPlayTimer) {
            clearTimeout(autoPlayTimer);
            autoPlayTimer = null;
        }
    }

    function nextStage() {
        currentStageIndex = (currentStageIndex + 1) % stageKeys.length;
        setStage(stageKeys[currentStageIndex], true);
    }

    function setStage(stage, fromAuto = false) {
        const data = stages[stage] || stages.prd;
        currentStageIndex = stageKeys.indexOf(stage);
        if (currentStageIndex === -1) currentStageIndex = 0;

        section.dataset.stage = stage;
        resetProgressBars();

        controls.forEach(control => {
            const active = control.dataset.demoStage === stage;
            control.classList.toggle('active', active);
            control.setAttribute('aria-selected', String(active));
            control.setAttribute('tabindex', active ? '0' : '-1');
            if (active && stagePanel && control.id) {
                stagePanel.setAttribute('aria-labelledby', control.id);
            }
        });

        // Toggle Preview Screenshots
        previewImgs.forEach(img => {
            const match = img.id === `motion-preview-img-${stage}`;
            img.classList.toggle('active', match);
        });

        if (inputTitle) inputTitle.textContent = data.inputTitle;
        if (inputCopy) inputCopy.textContent = data.inputCopy;
        if (brainCopy) brainCopy.textContent = data.brainCopy;
        if (outputTitle) outputTitle.textContent = data.outputTitle;
        if (outputCopy) outputCopy.textContent = data.outputCopy;

        if (fromAuto) {
            startAutoPlay();
        } else {
            stopAutoPlay();
            // Fill current bar completely when manually selected
            const activeControl = controls[currentStageIndex];
            if (activeControl) {
                const bar = activeControl.querySelector('.motion-control-progress');
                if (bar) bar.style.width = '100%';
            }
        }
    }

    controls.forEach(control => {
        control.addEventListener('click', () => {
            setStage(control.dataset.demoStage, false);
            if (typeof window.gtag === 'function') {
                window.gtag('event', 'switch_demo_stage', {
                    event_category: 'Engagement',
                    event_label: control.dataset.demoStage
                });
            }
        });
    });

    if (controlsList && controls.length) {
        controlsList.addEventListener('keydown', e => {
            const currentIndex = controls.indexOf(document.activeElement);
            if (currentIndex === -1) return;

            let nextIndex = null;
            if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                nextIndex = (currentIndex + 1) % controls.length;
            } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                nextIndex = (currentIndex - 1 + controls.length) % controls.length;
            } else if (e.key === 'Home') {
                nextIndex = 0;
            } else if (e.key === 'End') {
                nextIndex = controls.length - 1;
            }
            if (nextIndex === null) return;

            e.preventDefault();
            const nextControl = controls[nextIndex];
            nextControl.focus();
            setStage(nextControl.dataset.demoStage, false);
        });
    }

    // Pause on hover
    section.addEventListener('mouseenter', () => {
        isPaused = true;
    });

    section.addEventListener('mouseleave', () => {
        if (isPaused) {
            isPaused = false;
            progressStartTime = 0; // restart cycle cleanly
            progressAnimId = requestAnimationFrame(animateProgress);
        }
    });

    // Initial setup with auto-play
    setStage('prd', true);
})();

/* ── Demo video note ───────────────────────────────────── */
// The public demo modal remains intentionally disabled until an approved
// ProductOS walkthrough asset is available. The hero keeps the interactive
// tabbed preview visible without shipping a placeholder video iframe.

/* ── Mobile Visitor Quick-Save Detection ────────────────── */
(function initMobileDetection() {
    const card = document.getElementById('mobile-fallback-card');
    if (!card) return;

    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) || window.innerWidth < 768;
    if (isMobile) {
        card.classList.add('visible');
    }
})();

function copyTextWithFallback(text, onSuccess, onFailure) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(
            () => {
                if (onSuccess) onSuccess();
            },
            () => {
                fallbackCopy(text, onSuccess, onFailure);
            }
        );
    } else {
        fallbackCopy(text, onSuccess, onFailure);
    }

    function fallbackCopy(val, ok, fail) {
        const textarea = document.createElement('textarea');
        textarea.value = val;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        let copied = false;
        try {
            copied = document.execCommand('copy');
        } catch (err) {
            copied = false;
        } finally {
            document.body.removeChild(textarea);
        }
        if (copied) {
            if (ok) ok();
        } else if (fail) {
            fail();
        }
    }
}

function handleMobileReminderSubmit() {
    const msg = document.getElementById('mobile-success-msg');
    const installCommand = 'npx productos';

    const showCopied = () => {
        if (msg) {
            msg.textContent = '✓ Launch command (npx productos) copied to clipboard!';
            msg.style.display = 'block';
        }
        window.gtag('event', 'cta_copy_npx', {
            button_location: 'mobile_handoff',
            command: installCommand
        });
    };

    const copyToClipboard = () => {
        copyTextWithFallback(installCommand, showCopied, () => {
            if (msg) {
                msg.textContent = 'Run locally: ' + installCommand;
                msg.style.display = 'block';
            }
        });
    };

    if (navigator.share) {
        navigator.share({
            title: 'productOS',
            text: 'Run productOS locally with npx productos',
            url: 'https://www.npmjs.com/package/productos'
        }).then(() => {
            if (msg) {
                msg.textContent = '✓ ProductOS link shared!';
                msg.style.display = 'block';
            }
            window.gtag('event', 'cta_share_npx', {
                button_location: 'mobile_handoff_share',
                command: installCommand
            });
        }).catch((err) => {
            if (err && err.name === 'AbortError') return;
            copyToClipboard();
        });
    } else {
        copyToClipboard();
    }
}

/* ── GA4 Conversion & AI-Referrer Instrumentation + Hero Copy CTA ── */
(function initAnalyticsAndCopy() {
    const aiDomains = [
        'chatgpt.com', 'chat.openai.com', 'claude.ai', 'anthropic.com',
        'gemini.google.com', 'perplexity.ai', 'copilot.microsoft.com',
        'phind.com', 'you.com', 'poe.com', 'kagi.com'
    ];
    let matchedAI = null;
    if (document.referrer) {
        try {
            const refHost = new URL(document.referrer).hostname.toLowerCase();
            matchedAI = aiDomains.find(d => refHost === d || refHost.endsWith('.' + d)) || null;
        } catch {
            matchedAI = null;
        }
    }
    if (matchedAI) {
        window.gtag('set', 'user_properties', {
            traffic_origin_type: 'ai_chatbot',
            ai_source_domain: matchedAI
        });
        window.gtag('event', 'ai_referral_landing', {
            ai_source: matchedAI,
            landing_page: window.location.pathname
        });
    }

    function inferLocation(el) {
        if (el.dataset && el.dataset.location) return el.dataset.location;
        if (el.closest('.nav-mobile-menu')) return 'mobile_nav';
        if (el.closest('header, nav')) return 'navbar';
        if (el.closest('footer')) return 'footer';
        return 'page_cta';
    }

    document.querySelectorAll('a[href*="npmjs.com/package/productos"]').forEach(el => {
        el.addEventListener('click', () => {
            const location = inferLocation(el);
            window.gtag('event', 'cta_npx_click', {
                button_location: location,
                link_url: el.href
            });
            window.gtag('event', 'download', {
                event_category: 'Conversion',
                event_label: location,
                button_location: location
            });
        });
    });

    document.querySelectorAll('a[href]').forEach(el => {
        if (el.href.toLowerCase().includes('github.com/airesearchfactory/productos')) {
            el.addEventListener('click', () => {
                window.gtag('event', 'cta_github_click', {
                    button_location: inferLocation(el),
                    link_url: el.href
                });
            });
        }
    });

    const statusEl = document.getElementById('hero-copy-status');
    document.querySelectorAll('[data-copy-npx]').forEach(el => {
        const labelEl = el.querySelector('.hero-copy-label');
        const originalHtml = labelEl ? labelEl.innerHTML : el.innerHTML;
        let resetTimer = null;

        el.addEventListener('click', () => {
            const command = 'npx productos';
            const markCopied = () => {
                el.classList.remove('copy-failed');
                el.classList.add('copied');
                if (labelEl) {
                    labelEl.innerHTML = '✓ Copied: <code>npx productos</code>';
                } else {
                    el.textContent = '✓ Copied: npx productos';
                }
                if (statusEl) {
                    statusEl.textContent = 'Copied npx productos to clipboard';
                }
                if (resetTimer) clearTimeout(resetTimer);
                resetTimer = setTimeout(() => {
                    el.classList.remove('copied');
                    if (labelEl) {
                        labelEl.innerHTML = originalHtml;
                    } else {
                        el.innerHTML = originalHtml;
                    }
                    if (statusEl) {
                        statusEl.textContent = '';
                    }
                }, 2500);

                window.gtag('event', 'cta_copy_npx', {
                    button_location: (el.dataset && el.dataset.location) || 'hero',
                    command: command
                });
            };

            const markCopyFailed = () => {
                el.classList.remove('copied');
                el.classList.add('copy-failed');
                if (labelEl) {
                    labelEl.innerHTML = 'Copy manually: <code>npx productos</code>';
                } else {
                    el.textContent = 'Copy manually: npx productos';
                }
                if (statusEl) {
                    statusEl.textContent = 'Could not copy automatically. Run npx productos manually in your terminal.';
                }
                if (resetTimer) clearTimeout(resetTimer);
                resetTimer = setTimeout(() => {
                    el.classList.remove('copy-failed');
                    if (labelEl) {
                        labelEl.innerHTML = originalHtml;
                    } else {
                        el.innerHTML = originalHtml;
                    }
                    if (statusEl) {
                        statusEl.textContent = '';
                    }
                }, 4000);
            };

            copyTextWithFallback(command, markCopied, markCopyFailed);
        });
    });
})();
