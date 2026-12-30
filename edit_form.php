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
 * Form for editing block instances.
 *
 * @package   block_vitrinadb
 * @copyright 2023 David Herney @ BambuCo
 * @license   http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

/**
 * Form for editing block instances.
 *
 * @copyright 2023 David Herney @ BambuCo
 * @license   http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class block_vitrinadb_edit_form extends block_edit_form {
    /**
     * Defines forms elements.
     *
     * @param \moodleform $mform The form to add elements to.
     *
     * @return void
     */
    protected function specific_definition($mform) {
        global $CFG, $DB, $PAGE;

        // Fields for editing HTML block title and contents.
        $mform->addElement('header', 'configheader', get_string('blocksettings', 'block'));

        $mform->addElement('text', 'config_title', get_string('customtitle', 'block_vitrinadb'));
        $mform->setType('config_title', PARAM_TEXT);

        // Amount of courses shown at instance.
        $mform->addElement('text', 'config_singleamount', get_string('singleamountcourses', 'block_vitrinadb'), ['size' => 2]);
        $mform->setType('config_singleamount', PARAM_INT);
        $mform->setDefault('config_singleamount', 0);
        $mform->addHelpButton('config_singleamount', 'singleamountcourses', 'block_vitrinadb');

        // Tabs.
        $options = [
            '0' => get_string('no'),
            '1' => get_string('yes'),
        ];
        $mform->addElement('select', 'config_default', get_string('defaultsort', 'block_vitrinadb'), $options);
        $mform->setDefault('config_default', 1);

        $mform->addElement('select', 'config_recents', get_string('recents', 'block_vitrinadb'), $options);

        // Show greats tab config only if rating feature exists.
        $ratemanager = \block_vitrinadb\local\controller::get_ratemanager();
        $ratingavailable = $ratemanager::rating_available();

        if ($ratingavailable) {
            $mform->addElement('select', 'config_greats', get_string('greats', 'block_vitrinadb'), $options);
        }

        // Show premium tab config only if premium is available.
        if (\block_vitrinadb\local\controller::premium_available()) {
            $mform->addElement('select', 'config_premium', get_string('premium', 'block_vitrinadb'), $options);
        }

        // Select source course, based on global Categories setting and presence of database activities.
        $sourcecourseoptions = [0 => ''];

        // Read global categories configuration for this block.
        $globalcategories = get_config('block_vitrinadb', 'categories');
        $categoriesids = [];
        if (!empty($globalcategories)) {
            if (is_array($globalcategories)) {
                $categoriesids = array_map('intval', $globalcategories);
            } else {
                $categoriesids = array_filter(array_map('intval', explode(',', (string)$globalcategories)));
            }
        }

        $datamoduleid = $DB->get_field('modules', 'id', ['name' => 'data']);

        if ($datamoduleid) {
            $params = ['siteid' => SITEID, 'now' => time(), 'datamoduleid' => $datamoduleid];
            $categorywhere = '';

            if (!empty($categoriesids)) {
                list($catinsql, $catparams) = $DB->get_in_or_equal($categoriesids, SQL_PARAMS_NAMED, 'cat');
                $categorywhere = " AND c.category $catinsql";
                $params = array_merge($params, $catparams);
            }

            $sql = "SELECT DISTINCT c.id, c.fullname
                      FROM {course_modules} cm
                      JOIN {course} c ON c.id = cm.course
                     WHERE c.id <> :siteid
                       AND c.visible = 1
                       AND (c.enddate > :now OR c.enddate = 0)
                       AND cm.module = :datamoduleid
                       AND cm.deletioninprogress = 0" .
                   $categorywhere .
                   " ORDER BY c.fullname ASC";

            $sourcecourseoptions = [0 => ''] + $DB->get_records_sql_menu($sql, $params);
        }

        $mform->addElement('select', 'config_sourcecourse', get_string('sourcecourse', 'block_vitrinadb'), $sourcecourseoptions);
        $mform->addHelpButton('config_sourcecourse', 'sourcecourse', 'block_vitrinadb');

        // Channels multi-select. Options are loaded from the selected source course.
        $channelsselectoptions = [
            'multiple' => true,
            'noselectionstring' => get_string('selectchannels', 'block_vitrinadb'),
        ];
        $initialchannelsoptions = [];
        $savedsourcecourse = $this->block->config->sourcecourse ?? 0;
        if (!empty($savedsourcecourse)) {
            $initialchannelsoptions = $this->load_channels_options((int)$savedsourcecourse);
        }

        $mform->addElement('autocomplete', 'config_channels', get_string('channels', 'block_vitrinadb'), $initialchannelsoptions, $channelsselectoptions);
        $mform->addHelpButton('config_channels', 'channels', 'block_vitrinadb');

        // Split block content by selected channels in the block view,
        // rendering one independent section per channel. The catalog
        // page remains as a single unified list.
        $splitoptions = [
            '0' => get_string('no'),
            '1' => get_string('yes'),
        ];
        $mform->addElement('select', 'config_splitbychannels', get_string('splitbychannels', 'block_vitrinadb'), $splitoptions);
        $mform->addHelpButton('config_splitbychannels', 'splitbychannels', 'block_vitrinadb');

        // Tags filter configuration: choose which item tags are available
        // in the catalog filter. Options include standard tags and tags
        // already used on Database (mod_data) records.
        $tagoptions = [];
        $tagrecords = $DB->get_records_sql(
            "SELECT t.id, t.name
               FROM {tag} t
          LEFT JOIN {tag_instance} ti ON ti.tagid = t.id
                 AND ti.component = 'mod_data'
                 AND ti.itemtype = 'data_records'
           GROUP BY t.id, t.name, t.isstandard
             HAVING t.isstandard = 1 OR COUNT(ti.id) > 2
           ORDER BY t.isstandard DESC, t.name ASC"
        );

        foreach ($tagrecords as $tagrecord) {
            $tagoptions[$tagrecord->id] = $tagrecord->name;
        }

        if (!empty($tagoptions)) {
            $tagselectoptions = [
                'multiple' => true,
                'noselectionstring' => get_string('selecttags', 'block_vitrinadb'),
            ];

            $mform->addElement(
                'autocomplete',
                'config_tags',
                get_string('resourcetagsfilter', 'block_vitrinadb'),
                $tagoptions,
                $tagselectoptions
            );
            $mform->addHelpButton('config_tags', 'resourcetagsfilter', 'block_vitrinadb');
        }

        // Sort by default (per instance, same modes as global setting).
        $sortOptions = [
            'default' => get_string('sortdefault', 'block_vitrinadb'),
            'timecreated' => get_string('sortbytimecreated', 'block_vitrinadb'),
            'timemodified' => get_string('sortbytimemodified', 'block_vitrinadb'),
            'alphabetically' => get_string('sortalphabetically', 'block_vitrinadb'),
            'code' => get_string('sortbycode', 'block_vitrinadb'),
        ];
        $mform->addElement('select', 'config_sort', get_string('sortbydefault', 'block_vitrinadb'), $sortOptions);
        // $mform->setDefault('config_sort', 1);
        $mform->addHelpButton('config_sort', 'sortbydefault', 'block_vitrinadb');

        // Sort direction.
        $directionOptions = [
            'asc' => get_string('sortdirection_asc', 'block_vitrinadb'),
            'desc' => get_string('sortdirection_desc', 'block_vitrinadb'),
        ];
        $mform->addElement('select', 'config_sortdirection', get_string('sortdirection', 'block_vitrinadb'), $directionOptions);
        $mform->addHelpButton('config_sortdirection', 'sortdirection', 'block_vitrinadb');

        // Open target type
        $openOptions = [
            '_blank' => get_string('opendetailstarget_blank', 'block_vitrinadb'),
            '_self' => get_string('opendetailstarget_self', 'block_vitrinadb'),
        ];
        $mform->addElement('select', 'config_opendetailstarget', get_string('opendetailstarget', 'block_vitrinadb'), $openOptions);
        // $mform->setDefault('config_opendetailstarget', 1);
        $mform->addHelpButton('config_opendetailstarget', 'opendetailstarget', 'block_vitrinadb');

        // Template type.
        $templOptions = ['default' => get_string('default')];

        $path = $CFG->dirroot . '/blocks/vitrinadb/templates/';
        $files = array_diff(scandir($path), ['..', '.']);

        foreach ($files as $file) {
            if (is_dir($path . $file)) {
                $templOptions[$file] = $file;
            }
        }

        $mform->addElement('select', 'config_templatetype', get_string('templatetype', 'block_vitrinadb'), $templOptions);
        // $mform->setDefault('config_templatetype', 1);
        $mform->addHelpButton('config_templatetype', 'templatetype', 'block_vitrinadb');

        // Layout mode.
        $layoutOptions = [
            'tile' => get_string('layoutmode_tile', 'block_vitrinadb'),
            'line' => get_string('layoutmode_line', 'block_vitrinadb'),
        ];
        $mform->addElement('select', 'config_layoutmode', get_string('layoutmode', 'block_vitrinadb'), $layoutOptions);
        $mform->setDefault('config_layoutmode', 'tile');
        $mform->addHelpButton('config_layoutmode', 'layoutmode', 'block_vitrinadb');

        // ------

        $editoroptions = ['maxfiles' => EDITOR_UNLIMITED_FILES, 'noclean' => true, 'context' => $this->block->context];

        // Header HTML editor.
        $mform->addElement('editor', 'config_htmlheader', get_string('htmlheader', 'block_vitrinadb'), null, $editoroptions);
        $mform->setType('config_htmlheader', PARAM_RAW); // XSS is prevented when printing the block contents and serving files.

        // Footer HTML editor.
        $mform->addElement('editor', 'config_htmlfooter', get_string('htmlfooter', 'block_vitrinadb'), null, $editoroptions);
        $mform->setType('config_htmlfooter', PARAM_RAW); // XSS is prevented when printing the block contents and serving files.

        // New entry button text - displayed as floating button on catalog page.
        $mform->addElement('text', 'config_newentrytext', get_string('newentrytext', 'block_vitrinadb'), ['size' => 50]);
        $mform->setType('config_newentrytext', PARAM_TEXT);
        $mform->addHelpButton('config_newentrytext', 'newentrytext', 'block_vitrinadb');

        // Dynamically update channels options when source course changes.
        $PAGE->requires->js_call_amd('block_vitrinadb/edit_form', 'init', [
            get_string('loading', 'moodle'),
            get_string('selectchannels', 'block_vitrinadb'),
        ]);
    }

    /**
     * Load channels options from the first Database activity in the given course.
     *
     * @param int $courseid Course ID
     * @return array Channels options map value => label
     */
    private function load_channels_options(int $courseid): array {
        global $DB;

        if ($courseid <= 0) {
            return [];
        }

        $datamoduleid = $DB->get_field('modules', 'id', ['name' => 'data']);
        if (!$datamoduleid) {
            return [];
        }

        $cm = $DB->get_record_sql(
            "SELECT cm.id, cm.instance
               FROM {course_modules} cm
               JOIN {course} c ON c.id = cm.course
              WHERE c.id = :courseid
                AND c.visible = 1
                AND c.id <> :siteid
                AND (c.enddate > :now OR c.enddate = 0)
                AND cm.module = :datamoduleid
                AND cm.deletioninprogress = 0
           ORDER BY cm.id ASC",
            [
                'courseid' => $courseid,
                'siteid' => SITEID,
                'now' => time(),
                'datamoduleid' => $datamoduleid,
            ],
            IGNORE_MULTIPLE
        );

        if (!$cm || empty($cm->instance)) {
            return [];
        }

        $fields = $DB->get_records('data_fields', ['dataid' => (int)$cm->instance]);
        $targetfield = null;
        foreach ($fields as $field) {
            if (trim((string)$field->description) === 'channels') {
                $targetfield = $field;
                break;
            }
        }

        if (!$targetfield) {
            return [];
        }

        $options = [];

        if (!empty($targetfield->param1)) {
            $lines = preg_split('/[\r\n]+/', (string)$targetfield->param1);
            foreach ($lines as $line) {
                $line = trim($line);
                if ($line === '') {
                    continue;
                }
                $options[$line] = $line;
            }
        }

        if (empty($options)) {
            $contents = $DB->get_records('data_content', ['fieldid' => $targetfield->id], '', 'id, content');
            $seen = [];
            foreach ($contents as $content) {
                $parts = \block_vitrinadb\local\controller::normalize_channels_list((string)$content->content);
                foreach ($parts as $part) {
                    $part = trim($part);
                    if ($part === '' || isset($seen[$part])) {
                        continue;
                    }
                    $seen[$part] = true;
                    $options[$part] = $part;
                }
            }
        }

        return $options;
    }

    /**
     * Set the data for header and footer html draft.
     *
     * @param array $defaults
     * @return void
     */
    public function set_data($defaults) {
        if (!empty($defaults->config_channels) && !is_array($defaults->config_channels)) {
            $defaults->config_channels = \block_vitrinadb\local\controller::normalize_channels_list((string)$defaults->config_channels);
        }

        // Set data for header.
        if (!empty($this->block->config) && !empty($this->block->config->htmlheader)) {
            $htmlheader = $this->block->config->htmlheader;
            $draftidheader = file_get_submitted_draft_itemid('config_htmlheader');
            if (empty($htmlheader)) {
                $currenthtmlheader = '';
            } else {
                $currenthtmlheader = $htmlheader;
            }
            $defaults->config_htmlheader['text'] = file_prepare_draft_area(
                $draftidheader,
                $this->block->context->id,
                'block_vitrinadb',
                'content_header',
                0,
                ['subdirs' => true],
                $currenthtmlheader
            );
            $defaults->config_htmlheader['itemid'] = $draftidheader;
            $defaults->config_htmlheader['format'] = $this->block->config->htmlheaderformat ?? FORMAT_MOODLE;
        } else {
            $htmlheader = '';
        }

        // Set data for footer.
        if (!empty($this->block->config) && !empty($this->block->config->htmlfooter)) {
            $htmlfooter = $this->block->config->htmlfooter;
            $draftidfooter = file_get_submitted_draft_itemid('config_htmlfooter');
            if (empty($htmlfooter)) {
                $currenthtmlfooter = '';
            } else {
                $currenthtmlfooter = $htmlfooter;
            }
            $defaults->config_htmlfooter['text'] = file_prepare_draft_area(
                $draftidfooter,
                $this->block->context->id,
                'block_vitrinadb',
                'content_footer',
                0,
                ['subdirs' => true],
                $currenthtmlfooter
            );
            $defaults->config_htmlfooter['itemid'] = $draftidfooter;
            $defaults->config_htmlfooter['format'] = $this->block->config->htmlfooterformat ?? FORMAT_MOODLE;
        } else {
            $htmlfooter = '';
        }

        unset($this->block->config->htmlheader);
        unset($this->block->config->htmlfooter);
        parent::set_data($defaults);

        // Restore html header and html footer.
        if (!isset($this->block->config)) {
            $this->block->config = new stdClass();
        }
        $this->block->config->htmlheader = $htmlheader;
        $this->block->config->htmlfooter = $htmlfooter;
    }
}