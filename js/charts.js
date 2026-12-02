/* Interactive bar chart of the Dependentium results site.
 *
 * It reads the aggregate data that build_site.py embeds in index.html (<script type="application/json"
 * id="chart-data">) and draws horizontal bars in the #chart box: one metric at a time (file names, languages or
 * stars) for GitHub, GitLab or both. No library and no network: it also works opened from file://. Without
 * JavaScript the box stays hidden and the static tables of the page show the same data.
 */
(function () {
    'use strict';

    var BOTH = 'both';

    function formatNumber(value) {
        return typeof value === 'number' ? value.toLocaleString('en-US') : '—';
    }

    function formatShare(value) {
        return typeof value === 'number' ? value.toFixed(2) + ' %' : '—';
    }

    function makeElement(tag, className, text) {
        var element = document.createElement(tag);
        if (className) {
            element.className = className;
        }
        if (text !== undefined) {
            element.textContent = text;
        }
        return element;
    }

    function makeButton(label, pressed, onClick) {
        var button = makeElement('button', 'chart-button', label);
        button.type = 'button';
        button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
        button.addEventListener('click', onClick);
        return button;
    }

    function shownSources(data, state) {
        return state.shown === BOTH ? data.sources : [state.shown];
    }

    // Categories in the order of the first source shown, then those only the next one has.
    function categoriesOf(metric, sources) {
        var names = [];
        sources.forEach(function (source) {
            (metric.series[source] || []).forEach(function (item) {
                if (names.indexOf(item[0]) < 0) {
                    names.push(item[0]);
                }
            });
        });
        return names;
    }

    function findItem(metric, source, name) {
        var items = metric.series[source] || [];
        for (var index = 0; index < items.length; index += 1) {
            if (items[index][0] === name) {
                return items[index];
            }
        }
        return null;
    }

    function largestShare(metric, sources) {
        var largest = 0;
        sources.forEach(function (source) {
            (metric.series[source] || []).forEach(function (item) {
                if (typeof item[1] === 'number' && item[1] > largest) {
                    largest = item[1];
                }
            });
        });
        return largest || 1;
    }

    function describe(metric, source, name, item) {
        if (!item) {
            return source + ': ' + name + ', not in its top 10';
        }
        return source + ': ' + name + ', ' + formatShare(item[1]) + ' (' + formatNumber(item[2]) + ' ' +
            metric.unit + ')';
    }

    function drawRow(metric, sources, name, largest, detail) {
        var row = makeElement('div', 'bar-row');
        var lines = [];
        row.appendChild(makeElement('span', 'bar-label', name));
        var bars = makeElement('div', 'bar-group');
        sources.forEach(function (source) {
            var item = findItem(metric, source, name);
            var share = item && typeof item[1] === 'number' ? item[1] : 0;
            var line = makeElement('div', 'bar-line');
            var track = makeElement('span', 'bar-track');
            var fill = makeElement('span', 'bar-fill source-' + source.toLowerCase());
            fill.style.width = (100 * share / largest) + '%';
            track.appendChild(fill);
            line.appendChild(track);
            line.appendChild(makeElement('span', 'bar-value', item ? formatShare(item[1]) : '—'));
            bars.appendChild(line);
            lines.push(describe(metric, source, name, item));
        });
        row.appendChild(bars);
        row.tabIndex = 0;
        row.title = lines.join('\n');
        row.setAttribute('aria-label', lines.join('; '));
        function show() {
            detail.textContent = lines.join(' · ');
        }
        row.addEventListener('mouseenter', show);
        row.addEventListener('focus', show);
        return row;
    }

    function drawLegend(sources) {
        var legend = makeElement('p', 'chart-legend');
        sources.forEach(function (source) {
            var key = makeElement('span', 'legend-item');
            key.appendChild(makeElement('span', 'legend-swatch source-' + source.toLowerCase()));
            key.appendChild(document.createTextNode(source));
            legend.appendChild(key);
        });
        return legend;
    }

    function drawPlot(data, state, plot) {
        var metric = data.metrics.filter(function (each) { return each.key === state.metric; })[0];
        var sources = shownSources(data, state);
        var largest = largestShare(metric, sources);
        var detail = makeElement('p', 'chart-detail', 'Hover over or focus a bar to read its values.');
        detail.setAttribute('aria-live', 'polite');
        plot.textContent = '';
        plot.appendChild(makeElement('p', 'note', metric.note));
        plot.appendChild(drawLegend(sources));
        categoriesOf(metric, sources).forEach(function (name) {
            plot.appendChild(drawRow(metric, sources, name, largest, detail));
        });
        plot.appendChild(detail);
    }

    function drawControls(data, state, controls, plot) {
        var metricGroup = makeElement('div', 'chart-group');
        var sourceGroup = makeElement('div', 'chart-group');
        metricGroup.setAttribute('role', 'group');
        metricGroup.setAttribute('aria-label', 'Metric');
        sourceGroup.setAttribute('role', 'group');
        sourceGroup.setAttribute('aria-label', 'Source');
        // The buttons are drawn again, so the focus goes back to the one just pressed.
        function redraw(groupLabel) {
            drawControls(data, state, controls, plot);
            drawPlot(data, state, plot);
            var pressed = controls.querySelector('[aria-label="' + groupLabel + '"] [aria-pressed="true"]');
            if (pressed) {
                pressed.focus();
            }
        }
        data.metrics.forEach(function (metric) {
            metricGroup.appendChild(makeButton(metric.label, metric.key === state.metric, function () {
                state.metric = metric.key;
                redraw('Metric');
            }));
        });
        data.sources.concat([BOTH]).forEach(function (source) {
            var label = source === BOTH ? 'Both' : source;
            sourceGroup.appendChild(makeButton(label, source === state.shown, function () {
                state.shown = source;
                redraw('Source');
            }));
        });
        controls.textContent = '';
        controls.appendChild(metricGroup);
        controls.appendChild(sourceGroup);
    }

    function start() {
        var root = document.getElementById('chart');
        var source = document.getElementById('chart-data');
        if (!root || !source) {
            return;
        }
        var data = JSON.parse(source.textContent);
        if (!data.metrics || !data.metrics.length) {
            return;
        }
        var state = { metric: data.metrics[0].key, shown: BOTH };
        var controls = makeElement('div', 'chart-controls');
        var plot = makeElement('div', 'chart-plot');
        root.appendChild(makeElement('h3', '', 'Compare at a glance'));
        root.appendChild(controls);
        root.appendChild(plot);
        drawControls(data, state, controls, plot);
        drawPlot(data, state, plot);
        root.hidden = false;
    }

    start();
}());
