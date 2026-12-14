<?php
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
 * List of available courses.

 * @package   block_vitrinadb
 * @copyright 2023 David Herney @ BambuCo
 * @license   http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

require_once('../../config.php');
require_once('classes/output/catalog.php');

$instanceid = optional_param('id', 0, PARAM_INT);
$view = optional_param('view', 'default', PARAM_TEXT);
$filters = optional_param('filters', '', PARAM_TEXT);
$q = optional_param('q', '', PARAM_TEXT);
$authorid = optional_param('author', 0, PARAM_INT);
$pendingflag = optional_param('pending', 0, PARAM_INT);
$embed = optional_param('embed', 0, PARAM_INT);
// Optional channel name passed explicitly from a split-by-channel block
// section link. When present, it takes precedence over instance
// configuration for the initial channel selection.
$channelparam = optional_param('channel', '', PARAM_TEXT);

require_login(null, true);

$syscontext = context_system::instance();

$PAGE->set_context($syscontext);
$PAGE->set_url('/blocks/vitrinadb/index.php', [
    'id' => $instanceid,
    'view' => $view,
    'channel' => $channelparam,
]);
$embed = (int)$embed;
if ($embed === 1) {
    // Embedded/minimal view: hide global navigation and footer where possible.
    $PAGE->set_pagelayout('embedded');
    $PAGE->add_body_class('vitrinadb-embed');
} else {
    $PAGE->set_pagelayout('incourse');
}
$PAGE->set_heading(get_string('catalog', 'block_vitrinadb'));
$PAGE->set_title(get_string('catalog', 'block_vitrinadb'));

$uniqueid = \block_vitrinadb\local\controller::get_uniqueid();
\block_vitrinadb\local\controller::include_templatecss($instanceid);

$bypage = get_config('block_vitrinadb', 'amount');
if (empty($bypage)) {
    $bypage = 20;
}

$filtersselected = [];

if (!empty($filters)) {
    $filters = explode(';', $filters);

    $configuredcustomfields = \block_vitrinadb\local\controller::get_configuredcustomfields();
    $staticfilters = \block_vitrinadb\local\controller::get_staticfilters();

    foreach ($filters as $filter) {
        $filter = explode(':', $filter);

        if (count($filter) == 2) {
            $key = trim($filter[0]);

            // If the filter is categories and the block is configured to show specific categories, we ignore the filter.
            if ($key == 'categories' && !empty($instanceid)) {
                continue;
            }

            if (!in_array($key, $staticfilters) && !is_numeric($key)) {
                foreach ($configuredcustomfields as $customfield) {
                    if ($customfield->shortname == $key) {
                        $key = $customfield->id;
                        break;
                    }
                }
            }

            if ($key) {
                $filtersselected[] = (object) ['key' => $key, 'values' => explode(',', $filter[1])];
            }
        }
    }
}

if (!empty($q)) {
    $filtersselected[] = (object) ['key' => 'fulltext', 'values' => [$q]];
}

// Preselect author filter from URL parameter when provided. This allows
// links like .../index.php?author=123 to open the catalog already filtered
// by that user in the Author dropdown.
if (!empty($authorid)) {
    $hasauthorfilter = false;
    foreach ($filtersselected as $selected) {
        if ($selected->key === 'author') {
            $hasauthorfilter = true;
            break;
        }
    }

    if (!$hasauthorfilter) {
        $filtersselected[] = (object) ['key' => 'author', 'values' => [(string)$authorid]];
    }
}

// Preselect pending approval filter from URL parameter when provided for
// site administrators and course creators. This allows links like .../index.php?pending=1 to
// open the catalog already restricted to only pending approval records.
// A user may use the filter only when they have a non-empty
// "[database name]审批" profile field.
$pendingdataid = 0;
if (!empty($instanceid)) {
    $pendingdataid = \block_vitrinadb\local\controller::resolve_data_id_for_instance((int)$instanceid);
}
if (!empty($pendingflag) && (int)$pendingflag === 1 && \block_vitrinadb\local\controller::can_use_pending_filter($pendingdataid)) {
    $haspendingfilter = false;
    foreach ($filtersselected as $selected) {
        if ($selected->key === 'pending') {
            $haspendingfilter = true;
            break;
        }
    }

    if (!$haspendingfilter) {
        $filtersselected[] = (object) ['key' => 'pending', 'values' => ['1']];
    }
}

$categoriesids = [];
if (!empty($instanceid)) {
    $block = block_instance_by_id($instanceid);

    if ($block && !empty($block->config) && !empty($block->config->categories)) {
        // Categories in block config may be stored as an array or as a
        // comma-separated string. Normalise to an int array to avoid
        // passing null or scalars to count().
        if (is_array($block->config->categories)) {
            $categoriesids = $block->config->categories;
        } else {
            $categoriesids = array_filter(array_map('intval', explode(',', (string)$block->config->categories)));
        }
    }
}

if (!empty($categoriesids)) {
    $filtersselected[] = (object) ['key' => 'categories', 'values' => $categoriesids];
}

// If a channel has been passed explicitly in the URL (e.g. from a
// split-by-channel block section link), use it as the initial channels
// filter and ignore the block instance configuration for this purpose.
// Otherwise, fall back to the block instance channels configuration.
if (!empty($channelparam)) {
    $filtersselected[] = (object) ['key' => 'channels', 'values' => [$channelparam]];
} else if (!empty($instanceid)) {
    if (!isset($block)) {
        $block = block_instance_by_id($instanceid);
    }

    if ($block && !empty($block->config) && !empty($block->config->channels)) {
        if (is_array($block->config->channels)) {
            $configuredchannels = $block->config->channels;
        } else {
            $configuredchannels = \block_vitrinadb\local\controller::normalize_channels_list((string)$block->config->channels);
        }

        $configuredchannels = array_filter(array_map('trim', $configuredchannels), function($value) {
            return $value !== '';
        });
        $configuredchannels = array_values(array_unique($configuredchannels));

        if (!empty($configuredchannels)) {
            $filtersselected[] = (object) ['key' => 'channels', 'values' => $configuredchannels];
        }
    }
}

// Preselect tags filter from block configuration (Tags filter setting) when
// opening the catalog via "view all", so that the tag checkbox list (when
// present) matches the resources already being filtered by tags.
if (!empty($instanceid)) {
    if (!isset($block)) {
        $block = block_instance_by_id($instanceid);
    }

    if ($block && !empty($block->config) && !empty($block->config->tags)) {
        $configuredtags = [];

        if (is_array($block->config->tags)) {
            $configuredtags = $block->config->tags;
        } else {
            $configuredtags = [$block->config->tags];
        }

        $configuredtags = array_map('intval', $configuredtags);
        $configuredtags = array_filter($configuredtags);

        if (!empty($configuredtags)) {
            $values = array_map('strval', $configuredtags);

            $hastagfilter = false;
            foreach ($filtersselected as $selected) {
                if ($selected->key === 'tags') {
                    $hastagfilter = true;
                    break;
                }
            }

            if (!$hastagfilter) {
                $filtersselected[] = (object) ['key' => 'tags', 'values' => $values];
            }
        }
    }
}

// If no channels filter has been defined (neither via URL filters nor block
// instance configuration), preselect all available channels so that the UI
// state matches the "search in all channels" behaviour.
$haschannelfilter = false;
foreach ($filtersselected as $selected) {
    if ($selected->key === 'channels') {
        $haschannelfilter = true;
        break;
    }
}

if (!$haschannelfilter && !empty($instanceid)) {
    $catfilterview = get_config('block_vitrinadb', 'catfilterview');
    $nested = ($catfilterview == 'tree');

    $allchannels = \block_vitrinadb\local\controller::get_channels_filter_options((int)$instanceid, $nested);
    if (!empty($allchannels)) {
        $values = [];

        // Collect all channel values, including children in tree mode.
        $collectvalues = function(array $options, array &$acc) use (&$collectvalues) {
            foreach ($options as $opt) {
                if (!empty($opt['value'])) {
                    $acc[] = (string)$opt['value'];
                }
                if (!empty($opt['childs']) && is_array($opt['childs'])) {
                    $collectvalues($opt['childs'], $acc);
                }
            }
        };

        $collectvalues($allchannels, $values);

        if (!empty($values)) {
            $values = array_values(array_unique($values));
            $filtersselected[] = (object) ['key' => 'channels', 'values' => $values];
        }
    }
}

// Build catalog header metadata: [category] / [database activity name], and
// capture the related course so we can show its cover image on the catalog
// page header. Skip this when in embedded mode to keep the layout minimal.
$catalogmeta = '';
$catalogcourseimage = '';
$currentdatabasename = '';
$databasecmid = 0;
if ($embed !== 1 && !empty($instanceid)) {
    global $DB;

    // Use the block's controller helper to resolve the correct Database activity
    // for this instance. This respects sourcecourse first, then instance categories,
    // then global categories (for backward compatibility).
    $dataid = \block_vitrinadb\local\controller::resolve_data_id_for_instance($instanceid);

    if ($dataid > 0) {
        $datamoduleid = $DB->get_field('modules', 'id', ['name' => 'data']);

        if (!$datamoduleid) {
            $dataid = 0;
        }
    }

    if ($dataid > 0) {
        $sql = "SELECT cm.id, cm.course, cm.instance,
                       c.category AS categoryid,
                       c.fullname AS coursename,
                       cc.name AS categoryname,
                       d.name AS dataname
                  FROM {course_modules} cm
                  JOIN {course} c ON c.id = cm.course
                  JOIN {course_categories} cc ON cc.id = c.category
                  JOIN {data} d ON d.id = cm.instance
                 WHERE d.id = :dataid
                   AND c.visible = 1
                   AND c.id <> :siteid
                   AND (c.enddate > :now OR c.enddate = 0)
                                     AND cm.module = :datamoduleid
                   AND cm.deletioninprogress = 0";

        $paramsdb = [
            'dataid' => $dataid,
            'siteid' => SITEID,
            'now' => time(),
                        'datamoduleid' => $datamoduleid,
        ];

        if ($firstcm = $DB->get_record_sql($sql, $paramsdb, IGNORE_MULTIPLE)) {
            $catname = format_string($firstcm->categoryname, true);
            $coursename = format_string($firstcm->coursename, true);
            $dataname = format_string($firstcm->dataname, true);
            $currentdatabasename = (string)$firstcm->dataname;
            $databasecmid = (int)$firstcm->id;
            $catalogmeta = $catname . ' / ' . $coursename . ' / ' . $dataname;

            // Load the full course record to obtain its *explicit* cover image
            // (course overview image). Do not use generated or default images
            // here so that the catalog header image only appears when the
            // course has a real cover selected by the user.
            $course = get_course($firstcm->course);
            if ($course) {
                global $CFG;

                $coursecontext = \context_course::instance($course->id);
                $fs = get_file_storage();

                // Priority 1: dedicated course header image (theme_boost_union /
                // courseheaderimage). Resolve its CDN original first, then fall
                // back to the local pluginfile URL.
                $files = $fs->get_area_files(
                    $coursecontext->id,
                    'theme_boost_union',
                    'courseheaderimage',
                    0,
                    'itemid',
                    false
                );
                $headerfile = reset($files);

                if ($headerfile) {
                    $cdnurl = \block_vitrinadb\local\controller::get_cdn_image_url($headerfile);
                    if ($cdnurl !== '') {
                        $catalogcourseimage = $cdnurl;
                    } else {
                        $headerurl = \moodle_url::make_pluginfile_url(
                            $headerfile->get_contextid(),
                            $headerfile->get_component(),
                            $headerfile->get_filearea(),
                            $headerfile->get_itemid(),
                            $headerfile->get_filepath(),
                            $headerfile->get_filename()
                        );
                        $catalogcourseimage = (string)$headerurl;
                    }
                }

                // Priority 2: fall back to the course overview (cover) image when
                // no dedicated course header image is configured.
                if ($catalogcourseimage === '') {
                    $coursefull = new \core_course_list_element($course);
                    foreach ($coursefull->get_course_overviewfiles() as $file) {
                        // CDN original image first.
                        $cdnurl = \block_vitrinadb\local\controller::get_cdn_image_url($file);
                        if ($cdnurl !== '') {
                            $catalogcourseimage = $cdnurl;
                            break;
                        }

                        // Local pluginfile URL.
                        if ($file->is_valid_image()) {
                            $urlpath = '/' . $file->get_contextid() . '/' . $file->get_component() . '/';
                            $urlpath .= $file->get_filearea() . $file->get_filepath() . $file->get_filename();

                            $url = \moodle_url::make_file_url(
                                "$CFG->wwwroot/pluginfile.php",
                                $urlpath,
                                false
                            );

                            $catalogcourseimage = (string)$url;
                            break;
                        }
                    }
                }
            }
        }
    }
}

$pendingdenied = !empty($pendingflag) && (int)$pendingflag === 1 && !\block_vitrinadb\local\controller::can_use_pending_filter($pendingdataid);
$PAGE->requires->js_call_amd('block_vitrinadb/main', 'filters', [$uniqueid, $filtersselected, (int)$pendingdenied]);
$PAGE->requires->js_call_amd('block_vitrinadb/main', 'catalog', [$uniqueid, $view, $instanceid, $bypage]);

$PAGE->requires->js_init_code("require(['jquery'], function($) {
    if (window.vitrinadbKeepTreeExpandedBound) {
        return;
    }
    window.vitrinadbKeepTreeExpandedBound = true;

    var selector = '.path-blocks-vitrinadb .filtercontrol[data-key=\"channels\"] input.filteroption';

    $(document).on('mousedown.vitrinadbkeeptree', selector, function() {
        $(this).parents('.filter-optiongroup.haschilds').each(function() {
            var \$group = $(this);
            \$group.data('vitrinadb-expanded-before', \$group.hasClass('expanded') ? 1 : 0);
        });
    });

    $(document).on('change.vitrinadbkeeptree', selector, function() {
        $(this).parents('.filter-optiongroup.haschilds').each(function() {
            var \$group = $(this);
            if (\$group.data('vitrinadb-expanded-before')) {
                \$group.addClass('expanded');
                \$group.find('> .filter-option .tree-toggle')
                    .removeClass('fa-plus-circle')
                    .addClass('fa-minus-circle');
            }
        });
    });
});");

// In inner-title mode the whole page title bar is removed: the main
// heading is not rendered and the course name is the only title (overlaid
// on the banner). Read the global setting here, before the header renders.
$titlestyleglobal = get_config('block_vitrinadb', 'titlestyle');
if ($embed !== 1 && $titlestyleglobal === 'inner') {
    $PAGE->set_heading('');
    $PAGE->add_body_class('vitrinadb-inner-title');
}

echo $OUTPUT->header();

$summary = get_config('block_vitrinadb', 'summary');

// Render floating "New Entry" button on the left side of the catalog header
// when newentrytext is configured and a database activity is available.
$newentrytext = '';
if (!empty($instanceid) && $databasecmid > 0) {
    $block = block_instance_by_id($instanceid);
    if ($block && !empty($block->config) && !empty($block->config->newentrytext)) {
        $newentrytext = (string)$block->config->newentrytext;
    }
}

// Catalog title display style: dual (default, big header + meta subtitle)
// or inner (a single heading overlaid on the banner image, near the left
// edge, white text with a dark shadow).
$titlestyle = 'dual';
$titlestyleglobal = get_config('block_vitrinadb', 'titlestyle');
if (!empty($titlestyleglobal)) {
    $titlestyle = (string)$titlestyleglobal;
}


// In embedded mode, keep the page as clean as possible: skip catalog
// header meta, cover image and summary so only the core course list
// area is shown.
if ($embed !== 1) {
    // In inner title mode the long [category] / [course] / [database]
    // subtitle line is hidden; the course name is instead overlaid on the
    // banner image (see below), falling back to a styled meta line when no
    // banner image is available.
    $innertitle = '';
    if ($titlestyle === 'inner' && $catalogmeta !== '') {
        $innertitle = $coursename;
    }
    if ($catalogmeta !== '' && ($titlestyle !== 'inner' || empty($catalogcourseimage))) {
        echo html_writer::tag('div', s($catalogmeta), ['class' => 'vitrinadb-catalog-meta' . ($titlestyle === 'inner' ? ' vitrinadb-catalog-meta-inner' : '')]);
    }

    // Show the course cover image (if any) for the course that owns the
    // configured Database activity. It is displayed below the page header
    // (and catalog meta) and above the summary HTML.
    if (!empty($catalogcourseimage)) {
        $img = html_writer::empty_tag('img', [
            'src' => $catalogcourseimage,
            'alt' => '',
            'class' => 'vitrinadb-catalog-courseimage-img',
        ]);
        // Inner title mode: overlay the course name on the banner image,
        // near the left edge (white text with a dark shadow via CSS).
        $innertitlehtml = '';
        if ($innertitle !== '') {
            $innertitlehtml = html_writer::tag('div', s($innertitle), ['class' => 'vitrinadb-catalog-inner-title']);
        }
        // Single-node (channel) path indicator overlaid on the banner image.
        // main.js fills it in when a single channel node is clicked and
        // hides it otherwise.
        $channelpathhtml = html_writer::tag('div', '', ['class' => 'vitrinadb-catalog-channelpath']);

        // Inner title mode: overlay the course name on the banner image,
        // near the left edge (white text with a dark shadow via CSS).
        $coverimginner = $innertitlehtml . $img . $channelpathhtml;
        $coverimgdiv = html_writer::div($coverimginner, 'vitrinadb-catalog-courseimage' . ($innertitle !== '' ? ' vitrinadb-catalog-courseimage-hasinner' : ''));
        
        // Add new entry button (positioned absolutely over the cover image)
        if (!empty($newentrytext) && $databasecmid > 0) {
            $editurl = new moodle_url('/mod/data/edit.php', ['id' => $databasecmid]);
            $buttonhtml = html_writer::link($editurl, s($newentrytext), [
                'class' => 'vitrinadb-newentry-button',
                'target' => '_blank',
                'rel' => 'noopener noreferrer',
                'title' => s($newentrytext),
            ]);
            $coverimgdiv = html_writer::div(
                $innertitlehtml . $img . $channelpathhtml . html_writer::div($buttonhtml, 'vitrinadb-newentry-button-container'),
                'vitrinadb-catalog-courseimage' . ($innertitle !== '' ? ' vitrinadb-catalog-courseimage-hasinner' : '')
            );
        }
        
        echo $coverimgdiv;
    } else if (!empty($newentrytext) && $databasecmid > 0) {
        // If no cover image, still show the button in a separate container for visual consistency
        $editurl = new moodle_url('/mod/data/edit.php', ['id' => $databasecmid]);
        $buttonhtml = html_writer::link($editurl, s($newentrytext), [
            'class' => 'vitrinadb-newentry-button',
            'target' => '_blank',
            'rel' => 'noopener noreferrer',
            'title' => s($newentrytext),
        ]);
        echo html_writer::div($buttonhtml, 'vitrinadb-newentry-button-container vitrinadb-newentry-solo');
    }

    echo format_text($summary, FORMAT_HTML, ['trusted' => true, 'noclean' => true]);
}

$renderable = new \block_vitrinadb\output\catalog($uniqueid, $view, $instanceid, $currentdatabasename);
$renderer = $PAGE->get_renderer('block_vitrinadb');

echo $renderer->render($renderable);

echo $OUTPUT->footer();