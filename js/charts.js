/* Interactive charts of the Dependentium results site: plain JavaScript, no library and no network.
 *
 * js/data.js leaves the aggregate data in window.CHART_DATA: chart id -> {views: [view, ...]}. Each .plot box of the
 * page names its chart in data-chart. A view is drawn as horizontal bars (kind 'bars') or as lines (kind 'lines', SVG).
 * Every chart can hide series and also show its data as a table, or the original images of the dataset. The lines can
 * zoom, move and switch to log scales too. The format of the data is described in chart_series.py. Without JavaScript
 * the page shows the images.
 */
(function () {
    'use strict';

    const SVG = 'http://www.w3.org/2000/svg';
    const MARGIN = { top: 12, right: 18, bottom: 46, left: 62 };
    const HEIGHT = 360;
    // A zoom stops when this part of the whole range is left.
    const SMALLEST_ZOOM = 1 / 2000;
    const SMALLEST_DRAG = 8;
    const BARS_AT_FIRST = 12;
    const TABLE_ROWS = 200;

    // ========== TEXT ==========

    function formatNumber(value) {
        const digits = Math.abs(value) >= 100 || Number.isInteger(value) ? 0 : 2;
        // Small values keep their first digits: 0.00052 would be 0 with two decimals.
        if (value !== 0 && Math.abs(value) < 0.01) {
            return value.toLocaleString('en-US', { maximumSignificantDigits: 2 });
        }
        return value.toLocaleString('en-US', { maximumFractionDigits: digits });
    }

    // ``signed`` is for the differences, which say with + or - if they go up or down.
    function formatValue(value, unit, signed) {
        if (typeof value !== 'number') {
            return '—';
        }
        const size = Math.abs(value);
        const sign = value < 0 ? '−' : signed && value > 0 ? '+' : '';
        const number = unit === '%' ? size.toFixed(size !== 0 && size < 0.01 ? 4 : 2) : formatNumber(size);
        return sign + number + (signed || unit === '%' ? ' ' + unit : '').trimEnd();
    }

    // ``step`` is the distance between the ticks of a linear axis: it says how many decimals tell them apart.
    function formatTick(value, format, step) {
        if (format === 'year') {
            return String(value);
        }
        const size = Math.abs(value);
        const [divisor, suffix] = size >= 1e6 ? [1e6, 'M'] : size >= 1e4 ? [1e3, 'K'] : [1, ''];
        if (!step) {
            return formatNumber(value / divisor) + suffix;
        }
        const digits = Math.max(0, -Math.floor(Math.log10(step / divisor) + 1e-9));
        return (value / divisor).toLocaleString('en-US', { maximumFractionDigits: Math.min(digits, 12) }) + suffix;
    }

    function formatX(value, format) {
        if (format === 'year') {
            return String(value);
        }
        if (format === 'hours') {
            return value.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' h';
        }
        return formatNumber(value) + (format === 'bytes' ? ' bytes' : '');
    }

    // The values that the window of a step line holds: its point has the start, and the next one the end, which is out.
    function formatWindow(points, index, format) {
        const low = Math.ceil(points[index][2]);
        const high = Math.ceil(points[index + 1][2]) - 1;
        return high > low ? formatNumber(low) + ' to ' + formatX(high, format) : formatX(low, format);
    }

    // ========== ELEMENTS ==========

    function make(tag, className, text) {
        const element = document.createElement(tag);
        if (className) {
            element.className = className;
        }
        if (text !== undefined) {
            element.textContent = text;
        }
        return element;
    }

    function draw(parent, tag, attributes, text) {
        const element = document.createElementNS(SVG, tag);
        Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
        if (text !== undefined) {
            element.textContent = text;
        }
        parent.appendChild(element);
        return element;
    }

    function makeButton(label, onClick, pressed) {
        const button = make('button', 'chart-button', label);
        button.type = 'button';
        if (pressed !== undefined) {
            button.setAttribute('aria-pressed', String(pressed));
        }
        button.addEventListener('click', onClick);
        return button;
    }

    function addGroup(parent, label, buttons) {
        const group = make('div', 'chart-group');
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', label);
        group.append(...buttons);
        parent.appendChild(group);
    }

    // ========== SCALES ==========

    // A scale turns values into pixels and back. A log scale works on the logarithm of the values.
    function makeScale(domain, range, log) {
        const forward = log ? Math.log10 : (value) => value;
        const back = log ? (value) => 10 ** value : (value) => value;
        const [start, end] = domain.map(forward);
        const ratio = (range[1] - range[0]) / (end - start || 1);
        return {
            toPixel: (value) => range[0] + (forward(value) - start) * ratio,
            toValue: (pixel) => back(start + (pixel - range[0]) / ratio),
        };
    }

    function linearTicks([low, high], count) {
        const rough = (high - low) / count || 1;
        const power = 10 ** Math.floor(Math.log10(rough));
        const step = [1, 2, 5, 10].map((times) => times * power).find((each) => each >= rough);
        const ticks = [];
        for (let index = Math.ceil(low / step); index * step <= high + step / 1e6; index += 1) {
            // Multiplying and rounding avoids ticks such as 0.30000000000000004.
            ticks.push(Number((index * step).toPrecision(12)));
        }
        return ticks;
    }

    function logTicks([low, high], count) {
        const decades = Math.log10(high / low);
        const times = decades < 2.5 ? [1, 2, 5] : [1];
        const ticks = [];
        for (let power = Math.floor(Math.log10(low)); power <= Math.ceil(Math.log10(high)); power += 1) {
            times.forEach((each) => ticks.push(Number((each * 10 ** power).toPrecision(12))));
        }
        const inside = ticks.filter((tick) => tick >= low && tick <= high);
        if (inside.length < 3) {
            return linearTicks([low, high], count);
        }
        const every = Math.ceil(inside.length / (count + 2));
        return inside.filter((_tick, index) => index % every === 0);
    }

    // The distance between ticks when it is always the same, as on a linear axis; 0 when it is not.
    function tickStep(ticks) {
        const first = ticks[1] - ticks[0];
        const last = ticks[ticks.length - 1] - ticks[ticks.length - 2];
        return ticks.length > 2 && Math.abs(first - last) < first / 1000 ? first : 0;
    }

    // ========== DATA OF THE LINES ==========

    // The points that the scales can show, as [x to draw, y, x of the data]: a log scale has no 0, so a window that
    // starts at 0 is drawn from 1.
    function usablePoints(series, view, state) {
        const points = series.points.map(([x, y]) => [state.logX && view.step && x === 0 ? 1 : x, y, x]);
        return points.filter(([x, y], index) => {
            const next = points[index + 1];
            const empty = view.step && next && next[0] <= x;
            return !(state.logX && x <= 0) && !(state.logY && y !== null && y <= 0 && !view.step) && !empty;
        });
    }

    function wholeRange(view, state) {
        const values = view.series.flatMap((series) => usablePoints(series, view, state).map(([x]) => x));
        // A loop and not Math.min(...values), which fails with many points.
        return values.reduce(([low, high], x) => [Math.min(low, x), Math.max(high, x)], [Infinity, -Infinity]);
    }

    function shownSeries(view, state) {
        return view.series.filter((series) => !state.hidden.has(series.name));
    }

    // The index of the point to read at x: the window that holds it, or the closest point.
    function pointAt(points, x, view, state) {
        let low = 0;
        let high = points.length - 1;
        while (low < high) {
            const middle = Math.ceil((low + high) / 2);
            if (points[middle][0] <= x) {
                low = middle;
            } else {
                high = middle - 1;
            }
        }
        const next = points[low + 1];
        if (view.step || !next) {
            return low;
        }
        const distance = (value) => Math.abs(state.logX ? Math.log(value / x) : value - x);
        return distance(next[0]) < distance(points[low][0]) ? low + 1 : low;
    }

    // The lowest and highest y of the range shown, with the first point at each side: the line goes on to them.
    function verticalRange(lines, range, view, state) {
        let low = Infinity;
        let high = -Infinity;
        lines.forEach(({ points }) => points.forEach(([x, y], index) => {
            const end = points[index + 1] ? points[index + 1][0] : x;
            const start = !view.step && points[index - 1] ? points[index - 1][0] : x;
            if (y !== null && end >= range[0] && start <= range[1] && !(state.logY && y <= 0)) {
                low = Math.min(low, y);
                high = Math.max(high, y);
            }
        }));
        if (low > high) {
            return state.logY ? [1, 10] : [0, 1];
        }
        if (state.logY) {
            return [low / 1.3, high * 1.3];
        }
        // A share that gets near 100 % is drawn up to 100 %.
        return [0, view.y.unit === '%' && high > 80 ? 100 : high * 1.05 || 1];
    }

    // ========== TOOLTIP ==========

    function fillTooltip(tooltip, title, rows) {
        tooltip.textContent = '';
        tooltip.appendChild(make('p', 'tooltip-title', title));
        rows.forEach(({ color, name, value, extra }) => {
            const row = make('p', 'tooltip-row');
            row.append(make('span', 'tooltip-key color-' + color), make('strong', '', value), make('span', '', name));
            if (extra) {
                row.appendChild(make('span', 'tooltip-extra', extra));
            }
            tooltip.appendChild(row);
        });
        tooltip.hidden = false;
    }

    // Put the tooltip next to a point of the box, on the side where it fits.
    function placeTooltip(tooltip, box, x, y) {
        const right = x + 14;
        const fits = right + tooltip.offsetWidth <= box.clientWidth;
        const left = fits ? right : Math.max(0, x - 14 - tooltip.offsetWidth);
        tooltip.style.left = left + 'px';
        tooltip.style.top = Math.max(0, y - tooltip.offsetHeight / 2) + 'px';
    }

    // ========== LINES ==========

    function linePath(points, view, scaleX, scaleY, bottom, state) {
        let path = '';
        let open = false;
        points.forEach(([x, y], index) => {
            const px = scaleX.toPixel(x).toFixed(1);
            if (y === null) {
                open = false;
                return;
            }
            const py = (state.logY && y <= 0 ? bottom : scaleY.toPixel(y)).toFixed(1);
            path += (open ? 'L' : 'M') + px + ' ' + py;
            if (view.step && points[index + 1]) {
                path += 'H' + scaleX.toPixel(points[index + 1][0]).toFixed(1);
            }
            open = true;
        });
        return path;
    }

    function drawAxes(svg, view, state, frame) {
        const { range, vertical, scaleX, scaleY, width } = frame;
        const bottom = HEIGHT - MARGIN.bottom;
        const ticksX = (state.logX ? logTicks : linearTicks)(range, Math.max(3, Math.floor(width / 90)));
        const ticksY = (state.logY ? logTicks : linearTicks)(vertical, 6);
        const stepX = tickStep(ticksX);
        const stepY = tickStep(ticksY);
        ticksY.forEach((tick) => {
            const y = scaleY.toPixel(tick);
            draw(svg, 'line', { class: 'grid', x1: MARGIN.left, x2: width - MARGIN.right, y1: y, y2: y });
            const text = formatTick(tick, '', stepY) + (view.y.unit === '%' ? ' %' : '');
            draw(svg, 'text', { x: MARGIN.left - 8, y: y + 4, 'text-anchor': 'end' }, text);
        });
        ticksX.filter((tick) => view.x.format !== 'year' || Number.isInteger(tick)).forEach((tick) => {
            const x = scaleX.toPixel(tick);
            draw(svg, 'line', { class: 'grid', x1: x, x2: x, y1: MARGIN.top, y2: bottom });
            draw(svg, 'text', { x, y: bottom + 18, 'text-anchor': 'middle' }, formatTick(tick, view.x.format, stepX));
        });
        draw(svg, 'line', { class: 'axis', x1: MARGIN.left, x2: width - MARGIN.right, y1: bottom, y2: bottom });
        const middle = (MARGIN.left + width - MARGIN.right) / 2;
        draw(svg, 'text', { x: middle, y: HEIGHT - 6, 'text-anchor': 'middle', class: 'axis-label' }, view.x.label);
    }

    function drawLines(chart) {
        const { view, state, plot, tooltip } = chart;
        const width = plot.clientWidth;
        const whole = wholeRange(view, state);
        const range = state.range || whole;
        const lines = shownSeries(view, state).map((series) => ({ series, points: usablePoints(series, view, state) }));
        const vertical = verticalRange(lines, range, view, state);
        const bottom = HEIGHT - MARGIN.bottom;
        const scaleX = makeScale(range, [MARGIN.left, width - MARGIN.right], state.logX);
        const scaleY = makeScale(vertical, [bottom, MARGIN.top], state.logY);
        const frame = { range, whole, vertical, scaleX, scaleY, width };

        plot.appendChild(make('p', 'note', view.y.label));
        const holder = make('div', 'plot-area');
        const svg = draw(holder, 'svg', { width, height: HEIGHT, tabindex: 0, role: 'img' });
        const names = lines.map(({ series }) => series.name).join(', ');
        svg.setAttribute('aria-label', `${view.y.label} by ${view.x.label}: ${names}. Arrow keys read the values, ` +
            '+ and - zoom, 0 resets; the Table button shows the data.');
        drawAxes(svg, view, state, frame);
        const clip = 'clip-' + chart.id;
        const clipBox = draw(draw(svg, 'clipPath', { id: clip }), 'rect', { x: MARGIN.left, y: MARGIN.top - 4 });
        clipBox.setAttribute('width', Math.max(0, width - MARGIN.left - MARGIN.right));
        clipBox.setAttribute('height', bottom - MARGIN.top + 5);
        const marks = draw(svg, 'g', { 'clip-path': `url(#${clip})` });
        lines.forEach(({ series, points }) => {
            const path = linePath(points, view, scaleX, scaleY, bottom, state);
            draw(marks, 'path', { class: 'line stroke-' + series.color, d: path });
            if (view.markers) {
                // Outside the clipped group, which would cut the markers at the ends.
                const inside = points.filter(([x, y]) => y !== null && x >= range[0] && x <= range[1]);
                inside.forEach(([x, y]) => draw(svg, 'circle', {
                    class: 'marker fill-' + series.color, cx: scaleX.toPixel(x), cy: scaleY.toPixel(y), r: 4,
                }));
            }
        });
        frame.cross = draw(svg, 'line', { class: 'cross', y1: MARGIN.top, y2: bottom, visibility: 'hidden' });
        frame.dots = lines.map(({ series }) => draw(svg, 'circle', {
            class: 'marker fill-' + series.color, r: 5, visibility: 'hidden',
        }));
        frame.selection = draw(svg, 'rect', { class: 'selection', y: MARGIN.top, visibility: 'hidden' });
        frame.selection.setAttribute('height', bottom - MARGIN.top);
        holder.appendChild(tooltip);
        plot.appendChild(holder);
        listen(chart, svg, lines, frame);
    }

    // What a line has at x: {x, y, text}, where text names its window or the x of its point. Null where it has nothing.
    function readLine(points, x, view, state) {
        const index = points.length ? pointAt(points, x, view, state) : -1;
        const point = points[index];
        if (!point || point[1] === null || (view.step && x < point[0])) {
            return null;
        }
        const text = view.step ? formatWindow(points, index, view.x.format) : formatX(point[0], view.x.format);
        return { x: view.step ? x : point[0], y: point[1], text };
    }

    // Show the values of every line at x; return the x that was read.
    function readAt(chart, lines, frame, x) {
        const { view, state, tooltip } = chart;
        const isInside = (value) => value >= frame.range[0] && value <= frame.range[1];
        const distance = (reading) => Math.abs(frame.scaleX.toPixel(reading.x) - frame.scaleX.toPixel(x));
        const all = lines.map(({ points }) => readLine(points, x, view, state));
        const found = all.filter(Boolean).sort((first, second) => distance(first) - distance(second));
        const at = found.length ? found[0].x : x;
        // A line that has ended at that x, or that has its points in other places, has no value to compare.
        const readings = all.map((reading, index) => {
            const points = lines[index].points;
            const covers = reading && points[0][0] <= at && at <= points[points.length - 1][0];
            return covers && (reading.x === at || !view.markers) ? reading : null;
        });
        // Lines that read different windows or points say theirs next to the value.
        const texts = new Set(readings.filter(Boolean).map((reading) => reading.text));
        const title = texts.size === 1 ? [...texts][0] : formatX(view.step ? Math.round(at) : at, view.x.format);
        let top = HEIGHT / 2;
        const rows = lines.map(({ series }, index) => {
            const reading = readings[index];
            const dot = frame.dots[index];
            const visible = reading && !(state.logY && reading.y <= 0) && isInside(reading.x);
            dot.setAttribute('visibility', visible ? 'visible' : 'hidden');
            if (visible) {
                top = frame.scaleY.toPixel(reading.y);
                dot.setAttribute('cx', frame.scaleX.toPixel(reading.x));
                dot.setAttribute('cy', top);
            }
            return {
                color: series.color,
                name: series.name,
                value: formatValue(reading ? reading.y : null, view.y.unit),
                extra: reading && reading.text !== title ? '(' + reading.text + ')' : '',
            };
        });
        // After a big zoom the closest point can be outside the range shown.
        const pixel = frame.scaleX.toPixel(isInside(at) ? at : x);
        frame.cross.setAttribute('x1', pixel);
        frame.cross.setAttribute('x2', pixel);
        frame.cross.setAttribute('visibility', 'visible');
        fillTooltip(tooltip, title, rows);
        placeTooltip(tooltip, tooltip.parentNode, pixel, top);
        return at;
    }

    // The next x with data for the arrow keys, from any line; the first one when nothing was read yet.
    function nextX(lines, range, from, step) {
        const points = lines.flatMap((line) => line.points);
        const inside = points.filter(([x, y]) => y !== null && x >= range[0] && x <= range[1]);
        const xs = [...new Set(inside.map(([x]) => x))].sort((first, second) => first - second);
        if (from === null || !xs.length) {
            return xs.length ? xs[0] : range[0];
        }
        const others = xs.filter((x) => (step > 0 ? x > from : x < from));
        return others.length ? others[step > 0 ? 0 : others.length - 1] : from;
    }

    function listen(chart, svg, lines, frame) {
        const { view, state, tooltip } = chart;
        const left = MARGIN.left;
        const right = frame.width - MARGIN.right;
        let dragFrom = null;
        let readX = null;
        const pixelOf = (event) => Math.min(right, Math.max(left, event.clientX - svg.getBoundingClientRect().left));
        function leave() {
            tooltip.hidden = true;
            [frame.cross, frame.selection, ...frame.dots].forEach((mark) => mark.setAttribute('visibility', 'hidden'));
        }
        svg.addEventListener('pointerdown', (event) => {
            if (event.button === 0) {
                dragFrom = pixelOf(event);
                svg.setPointerCapture(event.pointerId);
            }
        });
        svg.addEventListener('pointermove', (event) => {
            const pixel = pixelOf(event);
            readX = readAt(chart, lines, frame, frame.scaleX.toValue(pixel));
            if (dragFrom !== null && Math.abs(pixel - dragFrom) >= SMALLEST_DRAG) {
                frame.selection.setAttribute('x', Math.min(pixel, dragFrom));
                frame.selection.setAttribute('width', Math.abs(pixel - dragFrom));
                frame.selection.setAttribute('visibility', 'visible');
            }
        });
        svg.addEventListener('pointerup', (event) => {
            const pixel = pixelOf(event);
            const from = dragFrom;
            dragFrom = null;
            if (from !== null && Math.abs(pixel - from) >= SMALLEST_DRAG) {
                setRange(chart, [Math.min(from, pixel), Math.max(from, pixel)].map(frame.scaleX.toValue));
            } else {
                readX = readAt(chart, lines, frame, frame.scaleX.toValue(pixel));
            }
        });
        // The browser cancels a touch that turns into a scroll of the page.
        svg.addEventListener('pointercancel', () => {
            dragFrom = null;
            leave();
        });
        // A finger leaves as soon as it is lifted: its values stay until another part of the page is touched.
        svg.addEventListener('pointerleave', (event) => {
            if (dragFrom === null && event.pointerType !== 'touch') {
                leave();
            }
        });
        svg.addEventListener('blur', leave);
        svg.addEventListener('dblclick', () => setRange(chart, null));
        // Only with Ctrl (or a pinch on a touchpad, which browsers report the same way): the wheel alone scrolls.
        svg.addEventListener('wheel', (event) => {
            if (event.ctrlKey) {
                event.preventDefault();
                zoom(chart, event.deltaY < 0 ? 0.7 : 1 / 0.7, frame.scaleX.toValue(pixelOf(event)));
            }
        }, { passive: false });
        svg.addEventListener('keydown', (event) => {
            // With a modifier they are shortcuts of the browser, such as Ctrl and + to zoom the page.
            if (event.ctrlKey || event.altKey || event.metaKey) {
                return;
            }
            const actions = { '+': () => zoom(chart, 0.5), '-': () => zoom(chart, 2), 0: () => setRange(chart, null) };
            const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
            if (step) {
                readX = readAt(chart, lines, frame, nextX(lines, frame.range, readX, step));
            } else if (actions[event.key]) {
                actions[event.key]();
                chart.plot.querySelector('svg').focus();
            } else {
                return;
            }
            event.preventDefault();
        });
    }

    // ========== ZOOM ==========

    // Show a range of x, kept inside the whole one; null shows everything.
    function setRange(chart, range) {
        const { view, state } = chart;
        const forward = state.logX ? Math.log10 : (value) => value;
        const back = state.logX ? (value) => 10 ** value : (value) => value;
        state.range = null;
        if (range) {
            const [first, last] = wholeRange(view, state).map(forward);
            let [low, high] = range.map(forward);
            const size = Math.max(high - low, (last - first) * SMALLEST_ZOOM);
            low = Math.max(first, Math.min(low, last - size));
            high = low + size;
            state.range = size >= (last - first) * 0.999 ? null : [back(low), back(high)];
        }
        drawChart(chart);
    }

    // Make the range shown ``times`` as wide around a value of x (its centre by default), or move it by a part of it.
    function zoom(chart, times, around, move) {
        const { view, state } = chart;
        const forward = state.logX ? Math.log10 : (value) => value;
        const back = state.logX ? (value) => 10 ** value : (value) => value;
        const [low, high] = (state.range || wholeRange(view, state)).map(forward);
        const centre = around === undefined ? (low + high) / 2 : forward(around);
        const shift = (move || 0) * (high - low);
        setRange(chart, [centre - (centre - low) * times + shift, centre + (high - centre) * times + shift].map(back));
    }

    // ========== BARS ==========

    function drawBars(chart) {
        const { view, state, plot, tooltip } = chart;
        const series = shownSeries(view, state);
        const rows = view.categories.map((name, index) => ({ name, index }))
            .filter(({ index }) => series.some((each) => typeof each.values[index] === 'number'));
        // The differences go in the order of their categories, and the last ones can be the biggest: all are shown.
        const shown = state.all || view.signed ? rows : rows.slice(0, BARS_AT_FIRST);
        const values = series.flatMap((each) => each.values.map((value) => value || 0));
        const lowest = Math.min(0, ...values);
        const span = Math.max(0, ...values) - lowest || 1;
        const holder = make('div', 'plot-area bars');
        shown.forEach(({ name, index }) => {
            const row = make('div', 'bar-row');
            const bars = make('div', 'bar-group');
            row.appendChild(make('span', 'bar-label', name));
            const details = series.map((each) => {
                const value = each.values[index];
                const text = formatValue(value, view.unit, view.signed);
                const line = make('div', 'bar-line');
                const fill = make('span', 'bar-fill color-' + each.color);
                const track = make('span', 'bar-track');
                fill.style.width = (100 * Math.abs(value || 0) / span) + '%';
                fill.style.marginLeft = (100 * (Math.min(0, value || 0) - lowest) / span) + '%';
                fill.classList.toggle('negative', value < 0);
                fill.hidden = !value;
                if (lowest < 0) {
                    const zero = make('span', 'bar-zero');
                    zero.style.left = (-100 * lowest / span) + '%';
                    track.appendChild(zero);
                }
                track.appendChild(fill);
                line.append(track, make('span', 'bar-value', text));
                bars.appendChild(line);
                const count = each.counts && each.counts[index];
                const note = (each.notes && each.notes[index]) || '';
                const extra = typeof count === 'number' ? formatNumber(count) + ' ' + view.count_unit : note;
                return { color: each.color, name: each.name, value: text, extra };
            });
            row.appendChild(bars);
            row.tabIndex = 0;
            row.setAttribute('role', 'img');
            row.setAttribute('aria-label', name + ': ' + details.map((each) => [each.name, each.value, each.extra]
                .filter(Boolean).join(' ')).join('; '));
            const show = (x) => {
                fillTooltip(tooltip, name, details);
                placeTooltip(tooltip, holder, x, row.offsetTop + row.offsetHeight / 2);
            };
            row.addEventListener('pointermove', (event) => show(event.clientX - holder.getBoundingClientRect().left));
            row.addEventListener('focus', () => show(holder.clientWidth / 2));
            row.addEventListener('pointerleave', () => { tooltip.hidden = true; });
            row.addEventListener('blur', () => { tooltip.hidden = true; });
            holder.appendChild(row);
        });
        holder.appendChild(tooltip);
        plot.appendChild(holder);
        if (shown.some(({ index }) => series.some((each) => typeof each.values[index] !== 'number'))) {
            plot.appendChild(make('p', 'note', '—: no figure, because it is outside the top list of that source or ' +
                'the source does not have it.'));
        }
        if (rows.length > BARS_AT_FIRST && !view.signed) {
            plot.appendChild(makeButton(state.all ? 'Show fewer' : `Show all ${rows.length}`, () => {
                state.all = !state.all;
                drawChart(chart);
            }));
        }
    }

    // ========== TABLE ==========

    function tableRows(view, state) {
        const series = shownSeries(view, state);
        if (view.kind === 'bars') {
            return view.categories.map((name, index) => [name].concat(series.flatMap((each) => {
                const cells = [formatValue(each.values[index], view.unit, view.signed)];
                const details = each.counts ? [formatValue(each.counts[index], '')] : [];
                return cells.concat(details, each.notes ? [each.notes[index] || '—'] : []);
            })));
        }
        const range = state.range || wholeRange(view, state);
        const rows = new Map();
        series.forEach((each, column) => {
            const points = usablePoints(each, view, state);
            points.forEach(([x, y], index) => {
                const end = view.step && points[index + 1] ? points[index + 1][0] : x;
                if (y === null || end < range[0] || x > range[1]) {
                    return;
                }
                const text = view.step ? formatWindow(points, index, view.x.format) : formatX(x, view.x.format);
                // Two points can share a text, so the x is a part of the key.
                const key = x + ' ' + text;
                rows.set(key, rows.get(key) || { x, text, values: series.map(() => null) });
                rows.get(key).values[column] = y;
            });
        });
        return [...rows.values()].sort((first, second) => first.x - second.x)
            .map(({ text, values }) => [text].concat(values.map((value) => formatValue(value, view.y.unit))));
    }

    function drawTable(chart) {
        const { view, state, plot } = chart;
        const series = shownSeries(view, state);
        const heads = view.kind === 'bars'
            ? ['Name'].concat(series.flatMap((each) => [each.name].concat(
                each.counts ? [`${each.name}, ${view.count_unit}`] : [], each.notes ? ['First → second'] : [],
            )))
            : [view.x.label].concat(series.map((each) => each.name));
        const rows = tableRows(view, state);
        const table = make('table');
        const head = make('tr');
        const body = make('tbody');
        heads.forEach((text) => head.appendChild(make('th', '', text)));
        rows.slice(0, TABLE_ROWS).forEach((cells) => {
            const row = make('tr');
            cells.forEach((text, index) => row.appendChild(make('td', index ? 'number' : '', text)));
            body.appendChild(row);
        });
        const top = make('thead');
        top.appendChild(head);
        table.append(top, body);
        const holder = make('div', 'chart-table');
        holder.appendChild(table);
        if (view.kind === 'lines') {
            plot.appendChild(make('p', 'note', view.y.label));
        }
        plot.appendChild(holder);
        if (!rows.length) {
            plot.appendChild(make('p', 'note', 'The range shown has no point. Zoom out in the chart to see more.'));
        }
        if (rows.length > TABLE_ROWS) {
            plot.appendChild(make('p', 'note', `First ${TABLE_ROWS} rows of ${formatNumber(rows.length)}. Zoom in ` +
                'the chart to see the rows of a range.'));
        }
    }

    // ========== IMAGES ==========

    // The original images of the chart are in its <noscript>, which the browser keeps as text: they load only here.
    function drawImages(chart) {
        const holder = make('div', 'chart-images');
        holder.innerHTML = chart.images;
        chart.plot.appendChild(holder);
    }

    // ========== CHART ==========

    function resetState(chart, index) {
        const view = chart.views[index];
        chart.view = view;
        chart.state = {
            index,
            hidden: new Set(),
            range: null,
            logX: view.kind === 'lines' && view.x.log,
            logY: view.kind === 'lines' && view.y.log,
            show: 'chart',
            all: false,
        };
    }

    function drawLegend(chart, controls) {
        const { view, state } = chart;
        if (view.series.length < 2) {
            return;
        }
        addGroup(controls, 'Series', view.series.map((series) => {
            const button = makeButton('', () => {
                // The last series stays: an empty chart says nothing.
                if (state.hidden.has(series.name)) {
                    state.hidden.delete(series.name);
                } else if (state.hidden.size < view.series.length - 1) {
                    state.hidden.add(series.name);
                }
                drawChart(chart);
            }, !state.hidden.has(series.name));
            button.classList.add('legend-button');
            button.append(make('span', 'legend-swatch color-' + series.color), series.name);
            return button;
        }));
    }

    function drawControls(chart) {
        const { view, state, controls } = chart;
        controls.textContent = '';
        const modes = [['chart', 'Interactive'], ['image', 'Image'], ['table', 'Table']];
        addGroup(controls, 'Show as', modes.filter(([key]) => key !== 'image' || chart.images).map(([key, label]) => (
            makeButton(label, () => {
                state.show = key;
                drawChart(chart);
            }, state.show === key)
        )));
        // The images are fixed: there is nothing to choose in them.
        if (state.show === 'image') {
            return;
        }
        if (chart.views.length > 1) {
            addGroup(controls, 'View', chart.views.map((each, index) => makeButton(each.label, () => {
                resetState(chart, index);
                drawChart(chart);
            }, index === state.index)));
        }
        drawLegend(chart, controls);
        if (view.kind === 'lines' && state.show === 'chart') {
            const scales = [['logX', 'Log x', view.x], ['logY', 'Log y', view.y]].filter(([, , axis]) => axis.can_log);
            if (scales.length) {
                addGroup(controls, 'Scales', scales.map(([key, label]) => makeButton(label, () => {
                    state[key] = !state[key];
                    // The range may start at 0, which a log scale does not have.
                    setRange(chart, key === 'logX' ? null : state.range);
                }, state[key])));
            }
            const buttons = [
                ['−', 'Zoom out', () => zoom(chart, 2), !state.range],
                ['+', 'Zoom in', () => zoom(chart, 0.5), false],
                ['←', 'Move left', () => zoom(chart, 1, undefined, -0.5), !state.range],
                ['→', 'Move right', () => zoom(chart, 1, undefined, 0.5), !state.range],
                ['Reset', 'Reset the zoom', () => setRange(chart, null), !state.range],
            ];
            addGroup(controls, 'Zoom', buttons.map(([text, label, action, disabled]) => {
                const button = makeButton(text, action);
                button.setAttribute('aria-label', label);
                button.title = label;
                button.disabled = disabled;
                return button;
            }));
        }
    }

    // Draw the buttons and the chart again. The buttons are new ones, so the focus goes back to the one just pressed.
    function drawChart(chart) {
        const buttons = () => [...chart.box.querySelectorAll('button')];
        const focused = buttons().indexOf(document.activeElement);
        const name = focused >= 0 ? document.activeElement.textContent : '';
        drawControls(chart);
        chart.plot.textContent = '';
        chart.tooltip.hidden = true;
        if (chart.state.show === 'table') {
            drawTable(chart);
        } else if (chart.state.show === 'image') {
            drawImages(chart);
        } else if (chart.view.kind === 'bars') {
            drawBars(chart);
        } else {
            drawLines(chart);
        }
        if (focused >= 0) {
            const same = buttons().find((button) => button.textContent === name && !button.disabled);
            // Reset disables itself, and "Show all" changes its text: then the chart, or the button in its place.
            (same || chart.plot.querySelector('svg') || buttons()[focused]).focus({ preventScroll: true });
        }
    }

    function start(box) {
        const data = window.CHART_DATA[box.dataset.chart];
        if (!data || !data.views.length) {
            return;
        }
        const originals = box.parentNode.querySelector('noscript');
        const chart = {
            id: box.dataset.chart,
            views: data.views,
            images: originals ? originals.textContent : '',
            box,
            controls: make('div', 'chart-controls'),
            plot: make('div', 'chart-plot'),
            tooltip: make('div', 'tooltip'),
        };
        chart.tooltip.hidden = true;
        box.append(chart.controls, chart.plot);
        resetState(chart, 0);
        // A chart in a closed group has no width: it is drawn when the group opens, and again when its width changes.
        let width = 0;
        new ResizeObserver(() => {
            if (box.clientWidth && box.clientWidth !== width) {
                width = box.clientWidth;
                drawChart(chart);
            }
        }).observe(box);
    }

    document.querySelectorAll('.plot[data-chart]').forEach(start);
}());
