// The menu and the sections of the page: plain JavaScript, no library. Without it every section is still there: both
// lists of steps are shown one after the other, and the groups of charts open with a click.
(function () {
    'use strict';

    // Mark in the menu the section that is being read: the last one whose top has passed the upper part of the window.
    const links = [...document.querySelectorAll('.menu-links a')];
    const sections = links.map((link) => document.querySelector(link.getAttribute('href')));

    function markSection() {
        const line = window.innerHeight * 0.3;
        let current = 0;
        sections.forEach((section, index) => {
            if (section.getBoundingClientRect().top <= line) {
                current = index;
            }
        });
        // On a tall window the last section can be too short to reach that line.
        if (window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) {
            current = sections.length - 1;
        }
        links.forEach((link, index) => {
            if (index === current) {
                link.setAttribute('aria-current', 'true');
            } else {
                link.removeAttribute('aria-current');
            }
        });
    }

    // Show the steps of one source at a time, with one button per source.
    function setUpSteps(chosenLabel) {
        const box = document.getElementById('step-buttons');
        const panels = [...document.querySelectorAll('.steps-panel')];
        const buttons = panels.map((panel) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'chart-button';
            button.textContent = panel.dataset.label;
            button.addEventListener('click', () => show(panel));
            box.appendChild(button);
            return button;
        });

        function show(chosen) {
            panels.forEach((panel, index) => {
                panel.hidden = panel !== chosen;
                buttons[index].setAttribute('aria-pressed', String(panel === chosen));
            });
            markSection();
        }

        show(panels.find((panel) => panel.dataset.label === chosenLabel) || panels[0]);
        box.hidden = false;
    }

    // Run an action when the charts of a group that was just opened are drawn: they take their height then.
    function afterDrawing(action) {
        requestAnimationFrame(() => requestAnimationFrame(action));
    }

    // Open the group of charts that the address points to, such as #charts-sizes or #chart-density.
    function openTarget() {
        const target = location.hash && document.getElementById(location.hash.slice(1));
        const group = target && target.closest('details');
        if (group) {
            group.open = true;
            afterDrawing(() => target.scrollIntoView());
        }
    }

    // A reload keeps the open groups, the steps and the place. Only a reload: a new visit starts from the beginning.
    const PLACE_KEY = 'dependentium-place';

    function savePlace() {
        const place = {
            open: [...document.querySelectorAll('details[open][id]')].map((group) => group.id),
            steps: document.querySelector('.steps-panel:not([hidden])').dataset.label,
            scroll: window.scrollY,
        };
        try {
            sessionStorage.setItem(PLACE_KEY, JSON.stringify(place));
        } catch (_error) {
            // The browser does not let this page store anything: a reload starts from the beginning.
        }
    }

    function readPlace() {
        const [visit] = performance.getEntriesByType('navigation');
        try {
            return visit && visit.type === 'reload' ? JSON.parse(sessionStorage.getItem(PLACE_KEY)) : null;
        } catch (_error) {
            return null;
        }
    }

    function restorePlace(place) {
        history.scrollRestoration = 'manual';
        document.querySelectorAll('details[id]').forEach((group) => {
            group.open = place.open.includes(group.id);
        });
        afterDrawing(() => {
            window.scrollTo(0, place.scroll);
            history.scrollRestoration = 'auto';
        });
    }

    const place = readPlace();
    setUpSteps(place && place.steps);
    if (place) {
        restorePlace(place);
    } else {
        openTarget();
    }
    markSection();
    window.addEventListener('pagehide', savePlace);
    window.addEventListener('hashchange', openTarget);
    window.addEventListener('scroll', markSection, { passive: true });
    window.addEventListener('resize', markSection);
}());
