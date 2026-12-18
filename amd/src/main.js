/* eslint linebreak-style: 0 */
// This file is part of Moodle - http://moodle.org/
//
// Moodle is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// Moodle is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with Moodle.  If not, see <http://www.gnu.org/licenses/>.

/**
 * Javascript to initialise the block.
 *
 * @module block_vitrinadb/main
 * @copyright 2023 David Herney @ BambuCo
 * @license   http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
import $ from 'jquery';
import {get_strings as getStrings} from 'core/str';
import Notification from 'core/notification';
import ModalFactory from 'core/modal_factory';
import ModalEvents from 'core/modal_events';
import Log from 'core/log';
import Ajax from 'core/ajax';

/**
 * Private functions.
 *
 */

// Current instance (optional).
var instanceid = [];

// Courses by page.
var bypage = [];

// Paging variable controls.
var paging = [];

// Filters box.
var $filtersbox = null;

// Global channels "select all" tri-state shared between filters() and
// loadCourses(): 'all' | 'none' | 'single'.
var gChannelsSelectAllState = 'all';
// When in 'single' mode and a node was clicked, the list of channel values
// (target subtree). Empty means "run against ALL channels" (node-external
// trigger).
var gSingleNodeValues = [];
// Channels the current user is allowed to approve, set when the
// pending-approval permission is restricted to specific categories (the
// "[database]审批" profile field holds concrete channel paths, not "*").
// Empty when permission covers ALL channels (then the query stays global).
var gPendingAllowedChannels = [];

// Loading courses.
var loading = false;

// Fixed filters per block instance.
var fixedfilters = [];

// Load strings.
var strings = [
    {key: 'courselinkcopiedtoclipboard', component: 'block_vitrinadb'},
    {key: 'nocoursesview', component: 'block_vitrinadb'},
    {key: 'nomorecourses', component: 'block_vitrinadb'},
    {key: 'loadmoreloadedcount', component: 'block_vitrinadb'},
    {key: 'pendingpermissionnotset', component: 'block_vitrinadb'},
    {key: 'layoutmode_more', component: 'block_vitrinadb'},
];
var s = [];

// Whether the "the selected author has no published content" notice has already
// been shown (only warned once per page load, to avoid repeats on paging).
var gAuthorEmptyNoticeShown = false;

// The author filter carried by the URL (?author=...). It drives the empty-notice
// and is used as a fallback when the dropdown has no matching option (e.g. the
// visitor never published, so the author is absent from the author list).
var gUrlAuthorFilter = '';

/**
 * Show a centered modal telling the visitor that the selected author (from the
 * URL author=... parameter) has no published content. Replaces the historical
 * window.alert(). All texts come from the block_vitrinadb language pack.
 */
function showPendingPermissionNotice() {

    getStrings([
        {key: 'pendingpermissionnotset', component: 'block_vitrinadb'},
        {key: 'authorempty_title', component: 'block_vitrinadb'},
    ]).then(function(strings) {
        var msgbody = strings[0];

        ModalFactory.create({
            type: ModalFactory.types.ALERT,
            title: strings[1],
            body: '',
        }).then(function(modal) {
            var root = modal.getRoot();
            root.find('.modal-dialog').addClass('modal-dialog-centered');
            modal.getBody().html(msgbody);
            modal.show();
            return modal;
        }).catch(function() {
            window.alert(msgbody);
        });
    }).catch(function() {
        window.alert('Unable to load the pending permission notice.');
    });
}
function showAuthorEmptyNotice() {

    if (gAuthorEmptyNoticeShown) {
        return;
    }
    gAuthorEmptyNoticeShown = true;

    getStrings([
        {key: 'authorempty', component: 'block_vitrinadb'},
        {key: 'authorempty_note', component: 'block_vitrinadb'},
        {key: 'authorempty_title', component: 'block_vitrinadb'},
    ]).then(function(strings) {
        var msgbody = strings[0] + '<br/>' + strings[1];

        ModalFactory.create({
            type: ModalFactory.types.ALERT,
            title: strings[2],
            body: '',
        }).then(function(modal) {
            var root = modal.getRoot();
            // Vertically center the dialog (Bootstrap native class).
            root.find('.modal-dialog').addClass('modal-dialog-centered');

            // Restore the historical behaviour: after dismissing the old alert
            // the author filter was dropped and all ("No limit") results were
            // shown again. Do the same when the modal closes.
            root.on(ModalEvents.hidden, function() {
                // Drop the URL author so the following no-limit reload no longer
                // filters by it.
                gUrlAuthorFilter = '';
                if ($filtersbox) {
                    var $authorSelect = $filtersbox.find('.filterauthor select[name="author"]');
                    if ($authorSelect.length) {
                        $authorSelect.val('');
                        $authorSelect.trigger('change');
                    }
                }
            });
            modal.getBody().html(msgbody);
            modal.show();
            return modal;
        }).catch(function() {
            window.alert(msgbody.replace(/<br\/?>/g, '\n'));
        });
    }).catch(function() {
        window.alert('Unable to load the author notice.');
    });
}

/**
 * Load strings from server.
 */
function loadStrings() {

    strings.forEach(one => {
        s[one.key] = one.key;
    });

    getStrings(strings).then(function(results) {
        var pos = 0;
        strings.forEach(one => {
            s[one.key] = results[pos];
            pos++;
        });
        return true;
    }).fail(function(e) {
        Log.debug('Error loading strings');
        Log.debug(e);
    });
}
// End of Load strings.

/**
 * Update the load-more button label with loaded count for current tab.
 *
 * @param {integer} uniqueid
 * @param {object} $tabcontent
 * @param {?integer} forcedloaded Optional explicit loaded count.
 */
function updateLoadMoreButtonLabel(uniqueid, $tabcontent, forcedloaded = null) {
    var view = $tabcontent.data('view');
    var loaded = 0;

    if (forcedloaded !== null && forcedloaded !== undefined) {
        loaded = parseInt(forcedloaded, 10) || 0;
    } else if (
        paging[uniqueid] !== undefined &&
        paging[uniqueid][view] !== undefined &&
        paging[uniqueid][view].loaded !== undefined
    ) {
        loaded = parseInt(paging[uniqueid][view].loaded, 10) || 0;
    }

    $tabcontent.find('.loadmore').each(function() {
        var $button = $(this);
        var basetext = $button.attr('data-loadmore-base');
        var counttext = '';

        if (!basetext) {
            basetext = ($button.text() || '').trim();
            basetext = basetext.replace(/\s*[（(][^)）]*[）)]\s*$/u, '');
            $button.attr('data-loadmore-base', basetext);
        }

        if (s.loadmoreloadedcount && s.loadmoreloadedcount !== 'loadmoreloadedcount') {
            counttext = s.loadmoreloadedcount.replace('{$a}', loaded);
        } else {
            counttext = '（已加载 ' + loaded + ' 条）';
        }

        $button.text(basetext + ' ' + counttext);
    });
}

/**
 * Load courses for a tab.
 *
 * @param {integer} uniqueid
 * @param {object} $tabcontent
 */
function loadCourses(uniqueid, $tabcontent, scrollToTop) {

    var view = $tabcontent.data('view');

    $tabcontent.addClass('loading');
    var $coursesbox = $tabcontent.find('.courses-list');

    if (paging[uniqueid] === undefined) {
        paging[uniqueid] = [];
    }

    if (paging[uniqueid][view] === undefined) {
        paging[uniqueid][view] = {
            loaded: 0,
            ended: false,
        };
    }

    // Not more courses.
    if (paging[uniqueid][view].ended) {
        $tabcontent.removeClass('loading');
        return;
    }

    // Check active filters.
    var filters = [];

    if ($filtersbox) {
        var $fulltextcontrol = $filtersbox.find('.filterfulltext input[name=q]');

        if ($fulltextcontrol.length > 0) {
            var $fulltext = $fulltextcontrol.val().trim();

            if ($fulltext) {
                filters.push({
                    'values': [$fulltext],
                    'type': 'fulltext',
                });
            }
        }

        // Author dropdown (single-select).
        var $authorcontrol = $filtersbox.find('.filterauthor select[name="author"]');
        if ($authorcontrol.length > 0) {
            var author = $authorcontrol.val();
            if (!author) {
                author = gUrlAuthorFilter || '';
            }
            if (author) {
                filters.push({
                    'values': [author],
                    'type': 'author',
                });
            }
        }

        // Tags dropdown filter (single-select). If a tag is selected, add a
        // "tags" filter for the backend.
        var $tagselect = $filtersbox.find('select[name="tagsfilter"]');
        if ($tagselect.length > 0) {
            var tagvalue = $tagselect.val();
            if (tagvalue) {
                filters.push({
                    'values': [tagvalue],
                    'type': 'tags',
                });
            }
        }

        // Pending approval checkbox.
        var $pendingcontrol = $filtersbox.find('.filterpending input[name="pending"]');
        if ($pendingcontrol.length > 0 && $pendingcontrol.is(':checked')) {
            filters.push({
                'values': ['1'],
                'type': 'pending',
            });
        }

        $filtersbox.find('.filtercontrol').each(function() {
            var $control = $(this);
            var key = $control.data('key');
            var values = [];

            $control.find('.filteroptions input:checked').each(function() {
                var $option = $(this);
                values.push($option.val());
            });

            if (key === 'channels') {
                // 判定本次查询的置顶作用域：
                //   - 全局查询（不发送 channels filter，后端仅应用全局置顶
                //     [pin]）：single 模式下由外部触发（无活动节点），或
                //     非 single 模式下已全选全部频道节点。
                //   - 频道查询（发送具体 channels filter，后端同时应用全局
                //     置顶 [pin] 与频道置顶 (pin)）：其余情况（single 模式下
                //     选中的节点，或勾选了部分频道）。
                //   - 全不选（发送空 channels filter）：后端返回空结果。
                var isGlobalChannelQuery = false;
                if (gChannelsSelectAllState === 'single') {
                    isGlobalChannelQuery = gSingleNodeValues.length === 0;
                } else {
                    var allChannelCount = $control.find('input.filteroption').length;
                    isGlobalChannelQuery = allChannelCount > 0 && values.length === allChannelCount;
                }

                if (!isGlobalChannelQuery) {
                    var channelValues = (gChannelsSelectAllState === 'single') ? gSingleNodeValues : values;
                    filters.push({
                        'values': channelValues,
                        'type': key
                    });
                }
            } else if (values.length > 0) {
                filters.push({
                    'values': values,
                    'type': key
                });
            } else if (key === 'tags') {
                // When the block has configured item tags, they are shown
                // as a checkbox list (key = "tags"). If the user
                // unchecks all of them, send an explicit empty "tags"
                // filter so that the backend knows tag filtering has been
                // intentionally cleared and does NOT fall back to the
                // block's default configured tags.
                filters.push({
                    'values': [],
                    'type': key
                });
            }
        });
    }
    // End of check active filters.

    // Apply any fixed filters configured for this block instance
    // (for example, a fixed channels filter when the block is
    // configured to split by channel into multiple sections).
    if (fixedfilters[uniqueid]) {
        fixedfilters[uniqueid].forEach(function(fixed) {
            // Remove existing filters of the same type so the
            // fixed filter takes precedence.
            filters = filters.filter(function(current) {
                return current.type !== fixed.type;
            });
            filters.push(fixed);
        });
    }

    var sort = '';
    var sortdirection = '';

    if ($filtersbox) {
        var $sortcontrol = $filtersbox.find('.filtersort select[name="sort"]');
        if ($sortcontrol.length > 0) {
            sort = $sortcontrol.val();
        }

        var $sortdirectioncontrol = $filtersbox.find('.filtersortdirection select[name="sortdirection"]');
        if ($sortdirectioncontrol.length > 0) {
            sortdirection = $sortdirectioncontrol.val();
        }
    }

    loading = true;
        Ajax.call([{
        methodname: 'block_vitrinadb_get_courses',
        args: {'view': view, 'filters': filters, 'instanceid': instanceid[uniqueid],
            'amount': bypage[uniqueid], 'initial': paging[uniqueid][view].loaded,
            'sort': sort, 'sortdirection': sortdirection},
        done: function(data) {

            // An author profile link (URL author=...) that returns no visible
            // records: show the author-specific notice. The author is read from
            // the dropdown, which filters() pre-selected from the URL before
            // this asynchronous response arrives. The dropdown itself is not
            // reliable as a trigger (it lists every author in the raw records,
            // including ones hidden/unapproved), so we react to the actual
            // empty query result instead.
            var activeAuthor = gUrlAuthorFilter || '';
            var emptyResult = !(data && data.length > 0);
            var firstLoad = (paging[uniqueid][view].loaded === 0);
            if (firstLoad && emptyResult && activeAuthor !== '') {
                showAuthorEmptyNotice();
            }

            if (data && data.length > 0) {
                paging[uniqueid][view].loaded += data.length;

                if (data.length < bypage[uniqueid]) {
                    paging[uniqueid][view].ended = true;
                }

                data.forEach(one => {
                    $coursesbox.append(one.html);
                });

            } else {
                paging[uniqueid][view].ended = true;
            }

            loading = false;
            $tabcontent.removeClass('loading');

            updateLoadMoreButtonLabel(uniqueid, $tabcontent);

            // After a fresh search, scroll straight to the top of the page so the user
            // does not have to scroll up to see the new results (e.g. when
            // triggering a search from the bottom of a long category tree).
            // Only when explicitly requested by the caller, and only when the
            // results column top has scrolled more than 150px above the current
            // window top (otherwise the top of the results is still in view and
            // no jump is needed).
            if (scrollToTop) {
                var $resultscolTop = $('#vitrina-resultscol');
                var scrollTriggered = $resultscolTop.length &&
                    $resultscolTop.offset().top < $(window).scrollTop() - 150;
                if (scrollTriggered) {
                    if (window.requestAnimationFrame) {
                        window.requestAnimationFrame(function() {
                            $('html, body').animate({scrollTop: 0}, 'fast');
                        });
                    } else {
                        $('html, body').animate({scrollTop: 0}, 'fast');
                    }
                }
            }

            if (paging[uniqueid][view].ended) {
                // If this sub-block (split-by-channel section) has no
                // records at all across all its tabs, hide the entire
                // section wrapper instead of showing an empty "no
                // courses" message.
                if (paging[uniqueid][view].loaded === 0) {
                    var totalloaded = 0;

                    if (paging[uniqueid] !== undefined) {
                        Object.keys(paging[uniqueid]).forEach(function(viewkey) {
                            if (paging[uniqueid][viewkey] !== undefined) {
                                totalloaded += paging[uniqueid][viewkey].loaded;
                            }
                        });
                    }

                    if (totalloaded === 0) {
                        var $section = $('[data-vitrinadb-uniqueid="' + uniqueid + '"]');
                        if ($section.length) {
                            $section.remove();
                            return;
                        }
                    }
                }

                $tabcontent.addClass('ended');
                $tabcontent.find('.loadmore').hide();

                var nocoursesbox = $tabcontent.find('.nocourses');
                var nocoursesmsg = '';
                if (paging[uniqueid][view].loaded == 0) {
                    nocoursesmsg = s.nocoursesview;
                    nocoursesbox.removeClass('hidden');
                } else {
                    // Only show the message if not is the first call when reached the end.
                    if (paging[uniqueid][view].loaded > bypage[uniqueid]) {
                        nocoursesmsg = s.nomorecourses;
                        nocoursesbox.removeClass('hidden');
                    }
                }
                nocoursesbox.html(nocoursesmsg);
            }
        },
        fail: function(e) {
            loading = false;
            $tabcontent.removeClass('loading');
            Notification.exception(e);
            Log.debug(e);
        }
    }]);

}

/**
 * Compute the paging geometry of a course list.
 *
 * Returns {pageView, maxScroll, totalPages} under the same model used by
 * refreshLineMode: one page equals one viewport width, paging snaps to full
 * page boundaries, and a trailing overflow narrower than a quarter of a card
 * is treated as "nothing to page through".
 *
 * Uses the cached values stored by refreshLineMode when available, so the
 * arrow handlers never need to recompute (and never read a transient,
 * in-flight scrollLeft during a smooth scroll animation).
 *
 * @param {object} el The courses-list DOM element.
 * @param {object} $tabcontent The active tabcontent jQuery object.
 * @returns {object}
 */
function linePaging(el, $tabcontent) {
    var cachedPages = $tabcontent.data('vitrina-line-totalpages');
    var cachedView = $tabcontent.data('vitrina-line-pageview');
    if (typeof cachedPages === 'number' && typeof cachedView === 'number') {
        return {
            pageView: cachedView,
            maxScroll: el.scrollWidth - el.clientWidth,
            totalPages: cachedPages
        };
    }
    var clientWidth = el.clientWidth;
    var scrollWidth = el.scrollWidth;
    var firstCard = el.children[0];
    var cardWidth = firstCard ? (firstCard.offsetWidth || 0) : 0;
    var pageView = Math.max(1, clientWidth);
    var maxScroll = scrollWidth - clientWidth;
    var minOverflow = Math.max(1, cardWidth * 0.25);
    var totalPages;
    if (maxScroll <= minOverflow) {
        totalPages = 1;
    } else {
        totalPages = Math.max(2, Math.ceil(maxScroll / pageView) + 1);
    }
    return {pageView: pageView, maxScroll: maxScroll, totalPages: totalPages};
}

/**
 * Flag that a programmatic (arrow) page jump is in flight.
 *
 * While the flag is set, refreshLineMode keeps the committed current page
 * index untouched, because the live scrollLeft during a smooth scroll is an
 * in-flight value that must not overwrite the page the arrows committed to.
 *
 * @param {object} $tabcontent The active tabcontent jQuery object.
 */
function flagLinePaging($tabcontent) {
    $tabcontent.data('vitrina-line-paging', true);
    var timer = $tabcontent.data('vitrina-line-paging-timer');
    if (timer) {
        window.clearTimeout(timer);
    }
    timer = window.setTimeout(function() {
        $tabcontent.data('vitrina-line-paging', false);
    }, 600);
    $tabcontent.data('vitrina-line-paging-timer', timer);
}

/**
 * Commit a new current page for the single-line mode and scroll to it.
 *
 * The arrow handlers never derive their jump target from the live scrollLeft
 * of a running smooth scroll (whose transient value used to absorb clicks and
 * deadlock on sub-pixel boundaries); they move the committed page index
 * instead, clamp it to the valid paging range and scroll to the matching page
 * offset. The committed index is written BEFORE the scroll so that any
 * refreshLineMode run while the animation is in flight (see flagLinePaging)
 * keeps the page the arrows committed to.
 *
 * @param {object} $tabcontent The active tabcontent jQuery object.
 * @param {object} el The courses-list DOM element.
 * @param {object} geometry The paging geometry from linePaging().
 * @param {integer} targetPage The 1-based page to navigate to.
 */
function setLinePage($tabcontent, el, geometry, targetPage) {
    targetPage = Math.max(1, Math.min(geometry.totalPages, targetPage));
    var targetLeft = (targetPage - 1) * geometry.pageView;
    $tabcontent.data('vitrina-line-current', targetPage);
    flagLinePaging($tabcontent);
    el.scrollLeft = Math.max(0, Math.min(geometry.maxScroll, targetLeft));
}

/**
 * Read the committed current page index (1-based) for a tab content.
 *
 * @param {object} $tabcontent The active tabcontent jQuery object.
 * @returns {integer}
 */
function getLineCurrentPage($tabcontent) {
    var currentPage = $tabcontent.data('vitrina-line-current');
    if (typeof currentPage !== 'number' || currentPage < 1) {
        return 1;
    }
    return currentPage;
}

/**
 * Refresh the single-line (horizontal scroll) display indicators for a tab:
 * the shared "N / Pages" label and the prev/next arrows. The controls are
 * shared at block level so this must only run for the currently active tab.
 *
 * @param {integer} uniqueid
 * @param {object} $tabcontent
 */
function refreshLineMode(uniqueid, $tabcontent) {
    var $blockcontent = $tabcontent.closest('.block_vitrina-content');
    if (!$blockcontent.hasClass('vitrina-layout-line')) {
        return;
    }

    // The N/Pages indicator (".vitrina-line-controls") is shared at block
    // level, so it MUST reflect only the currently active tab. When another
    // tab is clicked away, its list becomes display:none and its ResizeObserver
    // fires a delayed refresh with zero/empty data. That would wrongly overwrite
    // the shared control visibility and hide it. Ignore refreshes for any tab
    // that is not active so only the active one drives the shared controls.
    if (!$tabcontent.hasClass('active')) {
        return;
    }

    var $list = $tabcontent.find('.courses-list').first();
    var $controls = $blockcontent.find('.vitrina-line-controls').first();
    if (!$list.length || !$controls.length) {
        return;
    }

    var $current = $controls.find('.vitrina-line-current');
    var $total = $controls.find('.vitrina-line-total');

    var el = $list[0];

    // Whether there are still more course records not yet loaded/shown.
    var hasMore = false;
    var view = $tabcontent.data('view');
    if (paging[uniqueid] !== undefined && paging[uniqueid][view] !== undefined) {
        hasMore = !paging[uniqueid][view].ended;
    }

    // The N/Pages indicator and prev arrow must always be visible whenever
    // pagination applies (totalPages > 1), even if disabled. A "page" is one
    // viewport width and paging snaps to full-page boundaries (Math.floor),
    // so the total page count must use the same floor model as currentPage.
    // Computing totalPages early lets us drive visibility from it (robust)
    // instead of from the error-prone geometric overflow calculation below.
    // All layout-affecting properties are read once, before any DOM write,
    // so later reads never force the browser to synchronously recompute the
    // layout (which would trigger "Forced reflow" warnings).
    var clientWidth = el.clientWidth;
    var scrollWidth = el.scrollWidth;
    var scrollLeft = el.scrollLeft;
    var firstCard = $list.children().first()[0];
    var cardWidth = firstCard ? (firstCard.offsetWidth || 0) : 0;

    var pageView = Math.max(1, clientWidth);
    var maxScroll = scrollWidth - clientWidth;

    // Apply a tolerance to the page count: a tiny overflow (less than a
    // quarter of a course card width) is treated as "nothing to page
    // through", so we only show the "More..." action. Once the overflow is
    // at least a quarter card wide it is worth a second page, so the page
    // indicator and the arrows stay visible.
    var minOverflow = Math.max(1, cardWidth * 0.25);
    var totalPages;
    if (maxScroll <= 0) {
        totalPages = 1;
    } else if (maxScroll <= minOverflow) {
        // Negligible overflow: keep a single page, only "More..." applies.
        totalPages = 1;
    } else {
        // Meaningful overflow. Pages are aligned to one viewport width each, and
        // any trailing overflow narrower than a full viewport counts as one
        // extra (final) page, so the last arrow click reveals the leftover
        // tail instead of being lumped into the previous page.
        totalPages = Math.max(2, Math.ceil(maxScroll / pageView) + 1);
    }

    // Cache the paging geometry for the arrow handlers (see linePaging), so
    // they never have to read transient layout values (above all the
    // in-flight scrollLeft of a smooth scroll animation) to compute their
    // next jump target.
    $tabcontent.data('vitrina-line-totalpages', totalPages);
    $tabcontent.data('vitrina-line-pageview', pageView);

    // Show the controls whenever the content spans more than one page OR there
    // is still more to load. When there is nothing to page through but more
    // records exist, only the "More..." action is relevant.
    var showcontrols = hasMore || totalPages > 1;

    // Show/hide the whole control bar based on paging and remaining items.
    // The controls live next to the tab bar, so toggle on the block root.
    $blockcontent.toggleClass('has-overflow', showcontrols);

    // "More only" mode applies only when there is a single page (nothing to
    // paginate) but more records exist to load: hide the page indicator and
    // the prev arrow, leaving just the "More..." action. Whenever totalPages
    // > 1 this is never set, so N/Pages and the prev arrow stay visible.
    $blockcontent.toggleClass('vitrina-line-moreonly', hasMore && totalPages <= 1);

    // The committed page index (1-based) is the source of truth driving the
    // arrows. While a programmatic jump is in flight (the paging flag is
    // set), the live scrollLeft is a transient in-flight value and must NOT
    // overwrite the committed index. That is exactly why refreshing during a
    // smooth scroll never re-derives the arrows' page from the moving pixels.
    // Otherwise, re-sync from the real scroll position (manual scrolling,
    // window resizes, etc.). A +1px epsilon is added before flooring so a
    // sub-pixel settle just below a page boundary (e.g. 987.33px in a 987.33
    // viewport) still counts as the next page instead of rounding all the way
    // back, which is what made repeated clicks appear to "do nothing".
    var committedPage = $tabcontent.data('vitrina-line-current');
    if (typeof committedPage !== 'number' || committedPage < 1) {
        committedPage = 1;
    }
    if (!$tabcontent.data('vitrina-line-paging')) {
        var livePage;
        if (scrollLeft + clientWidth >= scrollWidth - 2) {
            livePage = totalPages;
        } else {
            livePage = Math.floor((scrollLeft + 1) / pageView) + 1;
            if (livePage < 1) {
                livePage = 1;
            }
        }
        committedPage = Math.min(livePage, totalPages);
        $tabcontent.data('vitrina-line-current', committedPage);
    } else if (committedPage > totalPages) {
        committedPage = totalPages;
        $tabcontent.data('vitrina-line-current', committedPage);
    }
    $current.text(committedPage);
    $total.text(totalPages);

    // Arrows.
    var $prev = $controls.find('.vitrina-line-prev');
    var $next = $controls.find('.vitrina-line-next');

    if (committedPage <= 1) {
        $prev.addClass('vitrina-line-disabled');
    } else {
        $prev.removeClass('vitrina-line-disabled');
    }

    // Show the "More..." label on the next arrow when there is more to load
    // and either we are fully at the end, or the whole row is a tiny overflow
    // (totalPages <= 1) that does not need pagination but still has more.
    if ((committedPage >= totalPages || totalPages <= 1) && hasMore) {
        $next.removeClass('vitrina-line-disabled');
        if (!$next.hasClass('vitrina-line-more-btn')) {
            $next.addClass('vitrina-line-more-btn');
            var moreText = $next.find('.vitrina-line-more-text');
            if (!moreText.length) {
                moreText = $('<span class="vitrina-line-more-text"></span>');
                $next.prepend(moreText);
            }
            var moreLabel = s.layoutmode_more || s.viewall || 'More';
            moreText.text(moreLabel);
        }
    } else {
        $next.removeClass('vitrina-line-more-btn');
        if (committedPage >= totalPages) {
            // At the very end and no more records: not clickable.
            $next.addClass('vitrina-line-disabled');
        } else {
            // Can still scroll right: clickable.
            $next.removeClass('vitrina-line-disabled');
        }
    }
}

/**
 * Bind the interactive behaviour of the single-line controls for a block.
 *
 * The controls are shared at block level (right of the tab bar) and act on
 * the currently active tab's course list.
 *
 * @param {integer} uniqueid
 * @param {object} $blockcontent
 */
function setupLineControls(uniqueid, $blockcontent) {
    if ($blockcontent.data('vitrina-line-bound')) {
        return;
    }
    $blockcontent.data('vitrina-line-bound', true);

    var $controls = $blockcontent.find('.vitrina-line-controls').first();
    if (!$controls.length) {
        return;
    }
    var $prev = $controls.find('.vitrina-line-prev');
    var $next = $controls.find('.vitrina-line-next');

    // Resolve the currently active tabcontent and its course list.
    // eslint-disable-next-line jsdoc/require-jsdoc
    function activeTabParts() {
        var $tabcontent = $blockcontent.find('.block_vitrina-tabcontent.active').first();
        if (!$tabcontent.length) {
            $tabcontent = $blockcontent.find('.block_vitrina-tabcontent').first();
        }
        var $list = $tabcontent.find('.courses-list').first();
        return {tabcontent: $tabcontent, list: $list};
    }

    // Prev: move back one committed page. The target never depends on the live
    // scrollLeft (which is transient during a smooth scroll animation), only on
    // the committed page index, so repeated fast clicks can never be absorbed
    // into the current page or deadlock on a sub-pixel boundary.
    $prev.on('click', function() {
        if ($(this).hasClass('vitrina-line-disabled')) {
            return;
        }
        var parts = activeTabParts();
        var el = parts.list[0];
        var $tabcontent = parts.tabcontent;
        if (!el) {
            return;
        }
        setLinePage($tabcontent, el, linePaging(el, $tabcontent), getLineCurrentPage($tabcontent) - 1);
    });

    // Next: move forward one committed page, or open the "view more" page when
    // the committed page is already at the end (or the row is a tiny overflow)
    // and a "view all" link exists. Like Prev, the decision and the jump target
    // come from the committed page index and the cached paging geometry, never
    // from the transient scrollLeft of a running smooth scroll.
    $next.on('click', function() {
        if ($(this).hasClass('vitrina-line-disabled') && !$(this).hasClass('vitrina-line-more-btn')) {
            return;
        }
        var parts = activeTabParts();
        var el = parts.list[0];
        var $tabcontent = parts.tabcontent;
        if (!el) {
            return;
        }

        var currentPage = getLineCurrentPage($tabcontent);
        var geometry = linePaging(el, $tabcontent);

        // Whether there are still more course records not yet loaded/shown.
        var hasMore = false;
        var view = $tabcontent.data('view');
        if (paging[uniqueid] !== undefined && paging[uniqueid][view] !== undefined) {
            hasMore = !paging[uniqueid][view].ended;
        }
        var hasMoreLink = $tabcontent.find('.loadmore[href]').length > 0;

        if ((currentPage >= geometry.totalPages || geometry.totalPages <= 1) && hasMore && hasMoreLink) {
            // The loadmore link carries the configured "open detail in" target
            // (block_vitrinadb/opendetailstarget) in its target attribute, so the
            // "More..." button must honour it just like the tile-mode loadmore
            // button does (instead of always navigating in the current window).
            var $more = $tabcontent.find('.loadmore[href]').first();
            var moreTarget = $more.attr('target') || '_self';
            if (moreTarget === '_blank') {
                window.open($more.attr('href'), '_blank');
            } else {
                window.location.href = $more.attr('href');
            }
            return;
        }

        if (currentPage >= geometry.totalPages) {
            return;
        }

        setLinePage($tabcontent, el, geometry, currentPage + 1);
    });

    // Keep the controls in sync while scrolling any tab's course list. The
    // handler is throttled to one run per animation frame (a smooth scroll
    // fires a scroll event each frame) to avoid doing layout reads and DOM
    // writes several times per frame while the row is animating.
    $blockcontent.find('.block_vitrina-tabcontent').each(function() {
        var $tabcontent = $(this);
        var rafPending = false;
        $tabcontent.find('.courses-list').on('scroll', function() {
            if (rafPending) {
                return;
            }
            rafPending = true;
            window.requestAnimationFrame(function() {
                rafPending = false;
                refreshLineMode(uniqueid, $tabcontent);
            });
        });
        // Re-evaluate the controls whenever the list is resized (e.g. the
        // browser window is resized), so the N/Pages indicator and the
        // arrows are shown/hidden and recomputed dynamically.
        if (window.ResizeObserver) {
            var $list = $tabcontent.find('.courses-list').first();
            var ro = new ResizeObserver(function() {
                if (uniqueid && uniqueid.length && !loading) {
                    window.setTimeout(function() {
                        refreshLineMode(uniqueid, $tabcontent);
                    }, 20);
                }
            });
            ro.observe($list[0]);
            $tabcontent.data('vitrina-line-ro', ro);
        }
    });
}

/**
 * Restart all controls to new course load.
 *
 * @param {integer} uniqueid
 */
function restartSearch(uniqueid) {
    paging[uniqueid] = [];
    $('#' + uniqueid + ' .block_vitrina-tabs [data-ref]').each(function() {
        var $tab = $(this);
        var $tabcontent = $($tab.attr('data-ref'));
        $tabcontent.removeClass('ended');
        $tabcontent.find('.loadmore').show();
        updateLoadMoreButtonLabel(uniqueid, $tabcontent, 0);
        $tabcontent.find('.nocourses').addClass('hidden');
        $tabcontent.find('.courses-list').empty();
    });
}

/**
 * Component initialization.
 *
 * @method init
 *
 * @param {integer} uniqueid
 */
export const init = (uniqueid = null) => {

    loadStrings();

    $('[data-vitrina-toggle]').on('click', function() {
        var $this = $(this);
        var cssclass = $this.attr('data-vitrina-toggle');
        var target = $this.attr('data-target');

        $(target).toggleClass(cssclass);
    });

    if (uniqueid) {
        $('#' + uniqueid + '.block_vitrina-content').each(function() {
            var $blockcontent = $(this);

            // Manage tabs.
            $blockcontent.find('.block_vitrina-tabs').each(function() {
                var $tabs = $(this);
                var tabslist = [];

                $tabs.find('[data-ref]').each(function() {
                    var $tab = $(this);
                    var $tabcontent = $($tab.data('ref'));
                    tabslist.push($tab);

                    $tab.on('click', function() {
                        tabslist.forEach(one => {
                            $(one.data('ref')).removeClass('active');
                        });

                        $tabs.find('.active[data-ref]').removeClass('active');
                        $tab.addClass('active');

                        if ($tabcontent) {
                            $tabcontent.addClass('active');

                            // Load courses only the first time.
                            var view = $tabcontent.data('view');

                            if (paging[uniqueid][view] === undefined) {
                                loadCourses(uniqueid, $tabcontent);
                            }

                            // Refresh the single-line controls for the now active tab. The list is
                            // coming from display:none, so wait until the browser
                            // has laid it out (next frame) before reading its
                            // width, otherwise clientWidth/scrollWidth are stale
                            // (often 0) and the shared controls get hidden.
                            if ($blockcontent.hasClass('vitrina-layout-line')) {
                                window.requestAnimationFrame(function() {
                                    refreshLineMode(uniqueid, $tabcontent);
                                });
                            }
                        }
                    });

                    $tabcontent.find('.loadmore').on('click', function() {
                        var $this = $(this);

                        // If is a link, do nothing. Only for buttons.
                        if ($this.attr('href')) {
                            return;
                        }

                        loadCourses(uniqueid, $tabcontent);
                    });

                    setupLineControls(uniqueid, $blockcontent);
                });

                // Load dynamic buttons.
                $blockcontent.find('[data-vitrina-tab]').each(function() {
                    var $button = $(this);

                    $button.on('click', function() {
                        var key = '.tab-' + $button.data('vitrina-tab');

                        tabslist.forEach($tab => {
                            if ($tab.data('ref').indexOf(key) >= 0) {
                                $tab.trigger('click');
                            }
                        });
                    });
                });
            });
        });
    }
};

/**
 * Initialize functions for the detail page.
 *
 */
export const detail = () => {
    strings.push({key: 'courselinkcopiedtoclipboard', component: 'block_vitrinadb'});

    $('input[name="courselink"]').on('click', function() {
        var $input = $(this);
        $input.select();
        document.execCommand("copy");

        var $msg = $('<div class="msg-courselink-copy">' + s.courselinkcopiedtoclipboard + '</div>');

        $input.parent().append($msg);
        window.setTimeout(function() {
            $msg.remove();
        }, 1600);
    });

    init();
};

/**
 * Initialize functions for the catalog page.
 *
 * @param {string} uniqueid
 * @param {string} view
 * @param {integer} currentinstanceid
 * @param {integer} currentbypage
 * @param {array} fixedfiltersArg Optional fixed filters to apply in all
 *        requests for this block instance (e.g. categories).
 */
export const catalog = (uniqueid, view, currentinstanceid = 0, currentbypage = 20, fixedfiltersArg = null) => {

    var meta = $('.vitrinadb-catalog-meta').first();
    var title = $('#page-header h1').first();
    if (meta.length && title.length) {
        meta.insertAfter(title);
    }

    instanceid[uniqueid] = currentinstanceid;
    bypage[uniqueid] = parseInt(currentbypage);

    if (fixedfiltersArg) {
        fixedfilters[uniqueid] = fixedfiltersArg;
    }

    var $tabcontent = $('#' + uniqueid + ' .tabs-content .tab-' + view);

    loadCourses(uniqueid, $tabcontent);

    init(uniqueid);
};

/**
 * Initialize the filter controls.
 *
 * @param {integer} uniqueid
 * @param {array} selectedfilters
 */
export const filters = (uniqueid, selectedfilters = [], pendingdenied = false) => {

    // Ensure localised strings are initialised before any preselected
    // pending filter permission checks run (e.g. URL pending=1).
    loadStrings();

    $filtersbox = $('#' + uniqueid);
    var $channelsControl = $filtersbox.find('.filtercontrol[data-key="channels"]');
    var $selectAllChannels = $channelsControl.find('.vitrinadb-channels-selectall');
    var $pendingcontrol = $filtersbox.find('.filterpending input[name="pending"]');
    var arrPrechecked = [];
    var hasArrPrechecked = false;

    // Tri-state selector for the channels "select all" checkbox.
    // 'all'    -> every channel selected;
    // 'none'   -> no channel selected (backend returns no resources);
    // 'single' -> "single-node" mode: channel checkboxes are hidden and
    //             clicking any node selects only that node (whole subtree);
    //             queries triggered outside the tree (fulltext/sort/...)
    //             run against ALL channels.
    var selectAllState = 'all';
    // Current selected node (full path value) when in 'single' mode.
    var singleNodeValue = null;
    // Whether the last filter change was triggered by clicking a tree node.
    var lastNodeTrigger = false;

    // Sync the "select all" checkbox visual state according to the current
    // tri-state mode. Pure UI: it never triggers searches nor restores the
    // pending permissions (that is done by applyPendingChannelPermissions).
    var refreshSelectAllUI = function() {
        if (!$selectAllChannels.length) {
            return;
        }

        // Drive the visual state through a dedicated data-state attribute so we
        // never rely on the native :checked / :indeterminate pseudo-classes
        // (which Boost Union and some browsers render unreliably).
        if (selectAllState === 'single') {
            $channelsControl.addClass('vitrina-single-mode');
            $selectAllChannels.attr('data-state', 'single');
            $selectAllChannels.prop('indeterminate', false);
            $selectAllChannels.prop('checked', false);
        } else {
            $channelsControl.removeClass('vitrina-single-mode');
            $selectAllChannels.prop('indeterminate', false);
            if (selectAllState === 'all') {
                $selectAllChannels.prop('checked', true);
                $selectAllChannels.attr('data-state', 'all');
            } else {
                $selectAllChannels.prop('checked', false);
                $selectAllChannels.attr('data-state', 'none');
            }
        }
    };

    // Whether the pending-approval permission currently disables channel
    // selection.
    var applyPendingDisabled = false;

    var updateTreeExpansion = function() {
        return;
    };

    var normalizeChannelPath = function(value) {
        return String(value || '').replace(/\u00a0/g, ' ').trim();
    };

    var getPendingPermissionMessage = function() {
        var raw = String(s.pendingpermissionnotset || '').trim();
        if (raw === '' || raw === 'pendingpermissionnotset') {
            return '尚未为您的账户设置审批指定类别的权限，如需开通请联系管理人员';
        }
        return raw;
    };

    var getChannelPathValue = function($checkbox) {
        var value = normalizeChannelPath($checkbox.val());
        if (value !== '') {
            return value;
        }

        var $label = $checkbox.closest('.filter-option').find('> label');
        var title = normalizeChannelPath($label.attr('title'));
        if (title !== '') {
            return title;
        }

        return normalizeChannelPath($label.text());
    };

    // Default-hidden container overlaid on the catalog banner. It shows the
    // active single-node channel path ("父节点\子节点") when a channel node
    // is picked and hides itself otherwise.
    var $channelPathBanner = $('.vitrinadb-catalog-channelpath').first();
    var $innerChannelTitle = $('.vitrinadb-catalog-inner-title').first();
    var updateChannelPathBanner = function(value) {
        if (!$channelPathBanner.length) {
            return;
        }
        var path = normalizeChannelPath(value);
        if (selectAllState === 'single' && path !== '') {
            $channelPathBanner.text(path.replace(/\//g, '\\')).show();
            if ($innerChannelTitle.length) {
                $innerChannelTitle.addClass('vitrinadb-catalog-channelpath-shown');
            }
        } else {
            $channelPathBanner.text('').hide();
            if ($innerChannelTitle.length) {
                $innerChannelTitle.removeClass('vitrinadb-catalog-channelpath-shown');
            }
        }
    };

    var setSelectAllDisabled = function(disabled) {
        if ($selectAllChannels.length) {
            $selectAllChannels.prop('disabled', disabled);
        }
    };

    var applyPendingChannelPermissions = function() {
        if (!$pendingcontrol.length || !$channelsControl.length) {
            return true;
        }

        var $allChannelCheckboxes = $channelsControl.find('input.filteroption');

        if (!$pendingcontrol.is(':checked')) {
            if (hasArrPrechecked) {
                $allChannelCheckboxes.each(function(index) {
                    $(this).prop('checked', !!arrPrechecked[index]);
                });
                hasArrPrechecked = false;
                arrPrechecked = [];
            }

            $allChannelCheckboxes.prop('disabled', false);
            setSelectAllDisabled(false);
            applyPendingDisabled = false;
            // Leaving the pending-approval filter: drop the restricted scope
            // and the node highlighting that were injected while checked.
            if (gPendingAllowedChannels.length > 0 || gSingleNodeValues.length > 0) {
                gPendingAllowedChannels = [];
                gSingleNodeValues = [];
            }
            if ($channelsControl.length) {
                $channelsControl.find('.filter-option').removeClass('vitrina-node-selected vitrina-node-ancestor vitrina-node-permitted');
            }
            updateChannelPathBanner('');
            updateTreeExpansion();
            refreshSelectAllUI();
            return true;
        }

        var permissionTitle = normalizeChannelPath($pendingcontrol.attr('title'));
        if (permissionTitle === '') {
            showPendingPermissionNotice();
            $pendingcontrol.prop('checked', false);
            return false;
        }

        if (!hasArrPrechecked) {
            arrPrechecked = [];
            $allChannelCheckboxes.each(function() {
                arrPrechecked.push($(this).is(':checked'));
            });
            hasArrPrechecked = true;
        }

        if (permissionTitle === '*') {
            $allChannelCheckboxes.prop('disabled', false);
            setSelectAllDisabled(false);
            applyPendingDisabled = false;
            $allChannelCheckboxes.prop('checked', true);
            // Permission covers all channels: keep the query global (no
            // concrete channels filter) and clear any node highlight.
            gPendingAllowedChannels = [];
            gSingleNodeValues = [];
            if ($channelsControl.length) {
                $channelsControl.find('.filter-option').removeClass('vitrina-node-selected vitrina-node-ancestor vitrina-node-permitted');
            }
            updateTreeExpansion();
            refreshSelectAllUI();
            return true;
        }

        var allowedPaths = {};
        permissionTitle.split(/\r?\n/).forEach(path => {
            var normalized = normalizeChannelPath(path);
            if (normalized !== '') {
                allowedPaths[normalized] = true;
            }
        });

        if (Object.keys(allowedPaths).length === 0) {
            showPendingPermissionNotice();
            $pendingcontrol.prop('checked', false);
            return false;
        }

        $allChannelCheckboxes.each(function() {
            var $checkbox = $(this);
            var channelpath = getChannelPathValue($checkbox);
            var isallowed = !!allowedPaths[channelpath];

            $checkbox.prop('checked', isallowed);
            $checkbox.prop('disabled', !isallowed);
        });

        setSelectAllDisabled(true);
        applyPendingDisabled = true;
        if (selectAllState === 'single') {
            // In single-node mode, keep only the allowed nodes clickable.
            $allChannelCheckboxes.off('click.vitrinasingle');
            $allChannelCheckboxes.each(function() {
                var $checkbox = $(this);
                var channelpath = getChannelPathValue($checkbox);
                var isallowed = !!allowedPaths[channelpath];
                $checkbox.prop('disabled', !isallowed);
            });

            // Restricted pending-approval permission: override the active scope
            // with the permitted channels so the query stays channel-scoped and
            // cannot broaden to unapproved categories (fixes over-permission).
            // Keep a permanent subtle highlight on every permitted node so the
            // user can always see them; a manually clicked node additionally
            // carries .vitrina-node-selected.
            gPendingAllowedChannels = Object.keys(allowedPaths);
            gSingleNodeValues = gPendingAllowedChannels.slice();
            $channelsControl.find('.filter-option').removeClass('vitrina-node-permitted');
            $allChannelCheckboxes.each(function() {
                var $checkbox = $(this);
                var channelpath = getChannelPathValue($checkbox);
                if (!!allowedPaths[channelpath]) {
                    $checkbox.closest('.filter-option').addClass('vitrina-node-permitted');
                }
            });
        }
        updateTreeExpansion();
        refreshSelectAllUI();
        return true;
    };

    var applyFilters = function(fromNode) {

        // A node-external trigger while in single-node mode: drop the active
        // single-node scope and search across ALL channels (as if every
        // category were selected), and clear the node highlight. The banner
        // subtitle must also disappear here: it only represents a node the
        // user explicitly clicked, not an external combination query.
        if (gChannelsSelectAllState === 'single' && !fromNode) {
            if (gPendingAllowedChannels.length === 0) {
                // No restricted pending-approval scope: drop the active
                // single-node scope and search across ALL channels (as if
                // every category were selected), clearing the node highlight.
                gSingleNodeValues = [];
                if ($channelsControl.length) {
                    $channelsControl.find('.filter-option').removeClass('vitrina-node-selected vitrina-node-ancestor vitrina-node-permitted');
                }
            }
            // Otherwise the pending-approval permission restricts the query to
            // the permitted channels (gSingleNodeValues already holds them);
            // keep that scope and the node highlighting intact.
            // Either way the query is not a node click, so hide the subtitle.
            updateChannelPathBanner('');
        }

        if (!loading) {
            restartSearch(uniqueid);
            loadCourses(uniqueid, $filtersbox.find('.block_vitrina-tabcontent.active'), true);
        }
    };

    selectedfilters.forEach(filter => {

        if (filter.key === 'fulltext') {
            $filtersbox.find('.filterfulltext input[name="q"]').val(filter.values.join(' '));
            return;
        }

        if (filter.key === 'author') {
            if (filter.values && filter.values.length > 0) {
                var authorValue = String(filter.values[0]);
                gUrlAuthorFilter = authorValue;
                var $authorselect = $filtersbox.find('.filterauthor select[name="author"]');
                if ($authorselect.length > 0) {
                    // Just pre-select the value from the URL. The author has no
                    // records fallback is handled where the query result is
                    // actually known to be empty (see loadCourses done).
                    $authorselect.val(authorValue);
                }
            }
            return;
        }

        if (filter.key === 'pending') {
            if (filter.values && filter.values.length > 0) {
                var pendingValue = String(filter.values[0]);
                if (pendingValue !== '' && pendingValue !== '0') {
                    // Check the "Only pending approval records" checkbox.
                    $filtersbox.find('.filterpending input[name="pending"]').prop('checked', true);
                }
            }
            return;
        }

        $filtersbox.find('.filtercontrol[data-key="' + filter.key + '"] .filteroptions').each(function() {
            var $filteroptions = $(this);

            filter.values.forEach(value => {
                $filteroptions.find('input[value="' + value + '"]').prop('checked', true);
            });
        });
    });

    $filtersbox.find('.filtercontrol .filteroptions input').on('change', function() { applyFilters(); });
    $filtersbox.find('.filtersort select[name="sort"]').on('change', function() { applyFilters(); });
    $filtersbox.find('.filtersortdirection select[name="sortdirection"]').on('change', function() { applyFilters(); });
    $filtersbox.find('.filterauthor select[name="author"]').on('change', function() { applyFilters(); });
    $filtersbox.find('.filtertags select[name="tagsfilter"]').on('change', function() { applyFilters(); });

    $filtersbox.find('.filterfulltext button').on('click', function() { applyFilters(); });
    $filtersbox.find('.filterfulltext input').on('keypress', function(e) {
        if (e.which == 13) {
            applyFilters();
        }
    });

    $filtersbox.find('.vitrina-filter-responsivebutton').on('click', function() {
        $filtersbox.addClass('opened-popup');
    });

    $filtersbox.find('.vitrina-filter-closebutton').on('click', function() {
        $filtersbox.removeClass('opened-popup');
    });

    // Initialize the channels filter as a collapsible tree when there are
    // parent channels with children. A channel value whose label starts
    // with "--" is treated as a child of the previous non-prefixed
    // channel in the list (built server-side).
    if ($channelsControl.length) {

        updateTreeExpansion = function() {
            $channelsControl.find('.filter-optiongroup.haschilds').each(function() {
                var $group = $(this);

                var hasSelectedDescendant = $group.find('ul.filteroptions input.filteroption:checked').length > 0;
                var isSelectedSelf = $group.find('> .filter-option > input.filteroption:checked').length > 0;
                var $icon = $group.find('> .filter-option .tree-toggle');

                if (hasSelectedDescendant || isSelectedSelf) {
                    $group.addClass('expanded');
                    $icon.removeClass('fa-plus-circle').addClass('fa-minus-circle');
                }
            });
        };

        // Initial expansion based on any preselected channels.
        updateTreeExpansion();

        // Initial sync for the select-all checkbox. The URL parameter
        // "single=1" makes the catalog page boot directly into single-node
        // mode (checkbox shows the dash, node checkboxes hidden).
        var urlParams = new URLSearchParams(window.location.search);
        if (urlParams.get('single') === '1') {
            selectAllState = 'single';
            gChannelsSelectAllState = 'single';
            gSingleNodeValues = [];
            $channelsControl.find('input.filteroption').prop('checked', false);
        } else {
            selectAllState = 'all';
            gChannelsSelectAllState = 'all';
        }
        refreshSelectAllUI();

        // In "single-node" mode a node is treated as an exact single node: only the
        // clicked node's own channel value is used (the backend matches it
        // within the "##value##" separators, so child nodes are not included).
        var collectSubtreeValues = function(target) {
            var normalized = normalizeChannelPath(target);
            if (normalized === '') {
                return [];
            }
            return [target];
        };

        // When a node is clicked in "single-node" mode, select that exact single
        // node, highlight it and its ancestors, and trigger a node-scoped
        // search.
        if ($selectAllChannels.length) {
            $channelsControl.on('click', '.filter-option label', function(e) {
                if (selectAllState !== 'single') {
                    return;
                }
                // Prevent the native label->checkbox toggling: in single-node
                // mode we drive the selection entirely from here.
                e.preventDefault();
                e.stopPropagation();

                var $label = $(this);
                var $option = $label.closest('.filter-option');
                var $checkbox = $option.find('.filteroption').first();
                if (!$checkbox.length || $checkbox.prop('disabled')) {
                    return;
                }

                var channelpath = getChannelPathValue($checkbox);
                if (channelpath === '') {
                    return;
                }

                // Highlight the selected node and all its ancestors.
                $channelsControl.find('.filter-option').removeClass('vitrina-node-selected');
                $option.addClass('vitrina-node-selected');
                $option.parents('.filter-optiongroup').addClass('vitrina-node-ancestor');

                // Store the exact single node as the active scope (no child nodes).
                gSingleNodeValues = collectSubtreeValues(channelpath);
                gChannelsSelectAllState = 'single';

                // Expand the tree towards the selected node if collapsed.
                $option.parents('.filter-optiongroup.haschilds').addClass('expanded');
                var $icon = $option.parents('.filter-optiongroup.haschilds').find('> .filter-option .tree-toggle');
                $icon.removeClass('fa-plus-circle').addClass('fa-minus-circle');

                // Overlay the selected node path on the catalog banner.
                updateChannelPathBanner(channelpath);

                applyFilters(true);
            });
        }

        // Toggle all channels. Because the "select all" checkbox supports a
        // third (indeterminate) state, we drive the cycle with click events:
        // 'all' -> 'none' -> 'single' -> 'all'.
        if ($selectAllChannels.length) {
            $selectAllChannels.on('click', function(e) {
                e.preventDefault();

                var next;
                if (selectAllState === 'all') {
                    next = 'none';
                } else if (selectAllState === 'none') {
                    next = 'single';
                } else {
                    next = 'all';
                }

                selectAllState = next;
                gChannelsSelectAllState = next;

                if (next === 'single') {
                    // Enter single-node mode: clear any previous node scope.
                    gSingleNodeValues = [];
                    updateChannelPathBanner('');
                } else {
                    gSingleNodeValues = [];

                    // In 'all' and 'none' the select-all checkbox also drives
                    // the underlying node checkboxes (historical behaviour).
                    var $allChannelCheckboxes = $channelsControl.find('input.filteroption');
                    $allChannelCheckboxes.prop('checked', (next === 'all'));
                }

                // Remove node highlighting when leaving single-node mode.
                if (next !== 'single') {
                    $channelsControl.find('.filter-option').removeClass('vitrina-node-selected vitrina-node-ancestor vitrina-node-permitted');
                    updateChannelPathBanner('');
                }

                refreshSelectAllUI();
                applyFilters();
            });
        }

        // Expand/collapse the whole tree when clicking the icon next to the
        // "channels" title.
        $channelsControl.on('click', '.tree-toggle-all', function(e) {
            e.preventDefault();
            e.stopPropagation();

            // If at least one parent node is still collapsed, expand all;
            // otherwise collapse everything.
            var expandAll = $channelsControl.find('.filter-optiongroup.haschilds:not(.expanded)').length > 0;

            $channelsControl.find('.filter-optiongroup.haschilds').each(function() {
                var $group = $(this);
                $group.toggleClass('expanded', expandAll);
                var $icon = $group.find('> .filter-option .tree-toggle');
                if (expandAll) {
                    $icon.removeClass('fa-plus-circle').addClass('fa-minus-circle');
                } else {
                    $icon.removeClass('fa-minus-circle').addClass('fa-plus-circle');
                }
            });

            var $selfIcon = $(this);
            if (expandAll) {
                $selfIcon.removeClass('fa-plus-circle').addClass('fa-minus-circle');
            } else {
                $selfIcon.removeClass('fa-minus-circle').addClass('fa-plus-circle');
            }
        });

        // Toggle expand/collapse when clicking on the parent icon.
        $channelsControl.on('click', '.tree-toggle', function(e) {
            e.preventDefault();
            e.stopPropagation();

            var $group = $(this).closest('.filter-optiongroup.haschilds');
            $group.toggleClass('expanded');

            var $icon = $group.find('> .filter-option .tree-toggle');
            if ($group.hasClass('expanded')) {
                $icon.removeClass('fa-plus-circle').addClass('fa-minus-circle');
            } else {
                $icon.removeClass('fa-minus-circle').addClass('fa-plus-circle');
            }
        });

        // Keep expansion state in sync with checkbox changes. In single-node mode
        // the generic change handler is not used (nodes are handled by the
        // label click binding), but we still refresh the select-all UI.
        $channelsControl.on('change', 'input.filteroption', function() {
            updateTreeExpansion();
            if (selectAllState === 'single') {
                return;
            }
            var $allChannelCheckboxes = $channelsControl.find('input.filteroption');
            if ($allChannelCheckboxes.length === 0) {
                selectAllState = 'none';
            } else {
                selectAllState = ($allChannelCheckboxes.filter(':checked').length === $allChannelCheckboxes.length)
                    ? 'all' : 'none';
            }
            refreshSelectAllUI();
        });
    }

    if ($pendingcontrol.length) {
        $pendingcontrol.on('change', function() {
            if (!applyPendingChannelPermissions()) {
                return;
            }
            applyFilters();
        });

        if ($pendingcontrol.is(':checked')) {
            applyPendingChannelPermissions();
        }
    }

    // The visitor opened the catalog with pending=1 but has no pending-approval
    // permission (checkbox is hidden): tell them with a centred modal.
    if (pendingdenied) {
        showPendingPermissionNotice();
    }

};