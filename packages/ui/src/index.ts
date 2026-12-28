// Barrel: export components and hooks only (never tests).
export { BookChapterPicker, DEFAULT_BOOK_CHAPTER_PICKER_LABELS } from './components/BookChapterPicker';
export type {
  BookChapterPickerLabels,
  BookChapterPickerProps,
  BookChapterPickerSearch,
  ReferenceSyntax,
} from './components/BookChapterPicker';
export { parseReference, filterBooks, getBookFilterText } from './components/bookReference';
export type { ParsedReference, ReferenceLookup } from './components/bookReference';
export { ReferencePicker, DEFAULT_REFERENCE_PICKER_LABELS } from './components/ReferencePicker';
export type { ReferencePickerLabels, ReferencePickerProps } from './components/ReferencePicker';
export { VerseSelector, DEFAULT_VERSE_SELECTOR_LABELS } from './components/VerseSelector';
export type { VerseSelection, VerseSelectorLabels, VerseSelectorProps, VerseTextLookup } from './components/VerseSelector';
export { mountVerseSelector } from './components/mountVerseSelector';
export type { VerseSelectorHandle } from './components/mountVerseSelector';
export { parseReferenceInput, suggestBooks } from './components/referenceInput';
export type { ReferenceValue, ReferenceInputOptions, ParseReferenceInputResult, BookSuggestion } from './components/referenceInput';
export { HighlightSwatch, DEFAULT_HIGHLIGHT_SWATCH_LABELS } from './components/HighlightSwatch';
export type { HighlightSwatchLabels, HighlightSwatchProps, HighlightSwatchValue } from './components/HighlightSwatch';
export { NotificationPreferences, DEFAULT_NOTIFICATION_PREFERENCES_LABELS } from './components/NotificationPreferences';
export type { NotificationPreferencesLabels, NotificationPreferencesProps } from './components/NotificationPreferences';
export { ExtensionPanelHost } from './components/ExtensionPanelHost';
export type { ExtensionPanelHostProps } from './components/ExtensionPanelHost';

export { MarkStylePicker, DEFAULT_MARK_STYLE_PICKER_LABELS } from './components/MarkStylePicker';
export type { MarkStylePickerLabels, MarkStylePickerProps } from './components/MarkStylePicker';
export { KeywordLegend, DEFAULT_KEYWORD_LEGEND_LABELS } from './components/KeywordLegend';
export type { KeywordLegendLabels, KeywordLegendProps, LegendRow, LegendSuggestion } from './components/KeywordLegend';
export { KeywordMarkEditor, DEFAULT_KEYWORD_MARK_EDITOR_LABELS } from './components/KeywordMarkEditor';
export type { KeywordMarkEditorLabels, KeywordMarkEditorProps, KeywordMarkEditorField } from './components/KeywordMarkEditor';
export { markCssColor } from './components/markStyle';
export { isFontInstalled, resetFontAvailabilityCache } from './fontAvailability';

// Genealogy explorer (task 0067). Layouts are computed by the app and passed in; nothing here imports them.
export { GenealogyView, DEFAULT_GENEALOGY_VIEW_LABELS } from './components/Genealogy/GenealogyView';
export type { GenealogyViewProps, GenealogyViewLabels, GenealogyViewport } from './components/Genealogy/GenealogyView';
export { PersonCard, DEFAULT_PERSON_CARD_LABELS } from './components/Genealogy/PersonCard';
export type { PersonCardProps, PersonCardLabels } from './components/Genealogy/PersonCard';
export { PersonSearch, DEFAULT_PERSON_SEARCH_LABELS } from './components/Genealogy/PersonSearch';
export type { PersonSearchProps, PersonSearchLabels } from './components/Genealogy/PersonSearch';
export { TribeLegend, DEFAULT_TRIBE_LEGEND_LABELS } from './components/Genealogy/TribeLegend';
export type { TribeLegendProps, TribeLegendLabels } from './components/Genealogy/TribeLegend';
export { LineageCompare, DEFAULT_LINEAGE_COMPARE_LABELS } from './components/Genealogy/LineageCompare';
export type { LineageCompareProps, LineageCompareLabels } from './components/Genealogy/LineageCompare';
export { GenealogyExplorer, DEFAULT_GENEALOGY_EXPLORER_LABELS } from './components/Genealogy/GenealogyExplorer';
export type { GenealogyExplorerProps, GenealogyExplorerLabels } from './components/Genealogy/GenealogyExplorer';
export { labelVisible, nearestInDirection, shapeOf } from './components/Genealogy/geometry';
export { TimelineView } from './components/Timeline/TimelineView';
export type { TimelineViewProps } from './components/Timeline/TimelineView';
export { TimelineItemCard } from './components/Timeline/TimelineItemCard';
export type { TimelineItemCardProps } from './components/Timeline/TimelineItemCard';
export { TimelinePanel } from './components/Timeline/TimelinePanel';
export type { TimelinePanelProps } from './components/Timeline/TimelinePanel';
export { useTimelineStore } from './components/Timeline/useTimelineStore';
export {
  DEFAULT_TIMELINE_VIEW_LABELS,
  DEFAULT_TIMELINE_ITEM_CARD_LABELS,
  DEFAULT_TIMELINE_PANEL_LABELS,
  DEFAULT_TIMELINE_KIND_LABELS,
  defaultFormatReference,
} from './components/Timeline/labels';
export type { TimelineViewLabels, TimelineItemCardLabels, TimelinePanelLabels } from './components/Timeline/labels';
export { defaultFormatRef, sectionVar, sectionVarOfVerse } from './components/xref/common';
export type { FormatRef } from './components/xref/common';
export { XrefHopper, DEFAULT_XREF_HOPPER_LABELS } from './components/xref/XrefHopper';
export type { XrefHopperProps, XrefHopperLabels } from './components/xref/XrefHopper';
export { XrefWebView, DEFAULT_XREF_WEB_LABELS } from './components/xref/XrefWebView';
export type { XrefWebViewProps, XrefWebViewLabels } from './components/xref/XrefWebView';
export { XrefCompassView, DEFAULT_XREF_COMPASS_LABELS } from './components/xref/XrefCompassView';
export type { XrefCompassViewProps, XrefCompassLabels } from './components/xref/XrefCompassView';
export { XrefArcView, DEFAULT_XREF_ARCS_LABELS } from './components/xref/XrefArcView';
export type { XrefArcViewProps, XrefArcViewLabels } from './components/xref/XrefArcView';

export { DEFAULT_WORD_STUDY_LABELS, fillTemplate, fillTemplateIsolated } from './components/wordStudyLabels';
export type { WordStudyLabels } from './components/wordStudyLabels';
export { WordStudyHeader } from './components/WordStudyHeader';
export type { WordStudyHeaderProps } from './components/WordStudyHeader';
export { RenderingChart } from './components/RenderingChart';
export type { RenderingChartProps } from './components/RenderingChart';
export { BookDistributionStrip } from './components/BookDistributionStrip';
export type { BookDistributionStripProps } from './components/BookDistributionStrip';
export { WordFamilyList } from './components/WordFamilyList';
export type { WordFamilyListProps } from './components/WordFamilyList';
export { SemanticRangeSummary } from './components/SemanticRangeSummary';
export type { SemanticRangeSummaryProps } from './components/SemanticRangeSummary';
export { OccurrenceRow, highlightWords } from './components/OccurrenceRow';
export type { OccurrenceRowProps } from './components/OccurrenceRow';
export { WordGroupEditor } from './components/WordGroupEditor';
export type { WordGroupEditorProps } from './components/WordGroupEditor';
export { WordStudyView } from './components/WordStudyView';
export type { WordStudyViewProps, WordStudyFilters } from './components/WordStudyView';
export { Popover } from './components/Popover';
export type { PopoverProps } from './components/Popover';
export { HoverCard } from './components/HoverCard';
export type { HoverCardProps } from './components/HoverCard';
export { BottomSheet, DEFAULT_BOTTOM_SHEET_LABELS } from './components/BottomSheet';
export type { BottomSheetProps, BottomSheetLabels } from './components/BottomSheet';
export { useFullscreen, FULLSCREEN_CLASS } from './components/fullscreen/useFullscreen';
export type { UseFullscreenOptions, FullscreenControl } from './components/fullscreen/useFullscreen';
export { FullscreenButton, DEFAULT_FULLSCREEN_BUTTON_LABELS } from './components/fullscreen/FullscreenButton';
export type { FullscreenButtonProps, FullscreenButtonLabels } from './components/fullscreen/FullscreenButton';
export { useHoverIntent } from './components/useHoverIntent';
export type { UseHoverIntentOptions } from './components/useHoverIntent';
export { SettingsForm, DEFAULT_SETTINGS_FORM_LABELS } from './components/SettingsForm';
export type { SettingsFormLabels, SettingsFormProps } from './components/SettingsForm';

export { MeasurePopup, DEFAULT_MEASURE_POPUP_LABELS } from './components/MeasurePopup';
export type { MeasurePopupProps, MeasurePopupLabels } from './components/MeasurePopup';

export { AssetList, DEFAULT_ASSET_LIST_LABELS } from './components/AssetList';
export type { AssetListProps, AssetListLabels, AssetListRow, AssetListStatus } from './components/AssetList';

export { SimilarList, DEFAULT_SIMILAR_LIST_LABELS, similarityStep } from './components/Similar/SimilarList';
export type { SimilarListProps, SimilarListLabels, SimilarListRow } from './components/Similar/SimilarList';

export { PackBuilder } from './components/PackBuilder';
export type {
  PackBuilderProps,
  PackBuilderRow,
  PackBuilderLabels,
  PackBuilderSummary,
  PackBuilderRun,
  PackBuilderRunState,
  PackBuilderStatus,
} from './components/PackBuilder';

// Quiz (task 0074): QuizPanel drives a core QuizEngine the app builds.
export { QuizPanel } from './components/Quiz/QuizPanel';
export { QuizLauncher } from './components/Quiz/QuizLauncher';
export type { QuizLauncherProps } from './components/Quiz/QuizLauncher';
export { QuizQuestionCard } from './components/Quiz/QuizQuestionCard';
export type { QuizQuestionCardProps } from './components/Quiz/QuizQuestionCard';
export { QuizSummary } from './components/Quiz/QuizSummary';
export type { QuizSummaryProps } from './components/Quiz/QuizSummary';
export { QuizSources } from './components/Quiz/QuizSources';
export type { QuizSourcesProps } from './components/Quiz/QuizSources';
export { DEFAULT_QUIZ_LABELS, fillLabel } from './components/Quiz/labels';
export type { QuizPanelProps, QuizLabels } from './components/Quiz/types';
// Explore question components (task 0288)
export * from './components/Explore';
// Quiz Practice (task 0284)
export {
  PracticePanel, PracticeTopBar, LocationDialog, TypesDialog, StudyDialog, OrderQuestion, OddQuestion, BlanksQuestion,
  PersistNotice, QuizModeTabs, DEFAULT_PRACTICE_LABELS, PRACTICE_STRING_KEYS, mergePracticeLabels,
} from './components/Quiz/Practice';
export type {
  PracticePanelProps, PracticeTopBarProps, LocationDialogProps, LocationValue, TypesDialogProps, TypesValue,
  StudyDialogProps, OrderQuestionProps, OddQuestionProps, BlanksQuestionProps, PersistNoticeProps, QuizModeTabsProps,
  PracticeLabels,
} from './components/Quiz/Practice';

export { ReadingPlanTodayCard, DEFAULT_READING_PLAN_TODAY_CARD_LABELS } from './components/ReadingPlans/ReadingPlanTodayCard';
export type { ReadingPlanTodayCardProps, ReadingPlanTodayCardLabels } from './components/ReadingPlans/ReadingPlanTodayCard';
export { ReadingPlanWeekStrip, DEFAULT_READING_PLAN_WEEK_STRIP_LABELS } from './components/ReadingPlans/ReadingPlanWeekStrip';
export type { ReadingPlanWeekStripProps, ReadingPlanWeekStripLabels } from './components/ReadingPlans/ReadingPlanWeekStrip';
export { ReadingPlanMonthCalendar, DEFAULT_READING_PLAN_MONTH_CALENDAR_LABELS } from './components/ReadingPlans/ReadingPlanMonthCalendar';
export type { ReadingPlanMonthCalendarProps, ReadingPlanMonthCalendarLabels } from './components/ReadingPlans/ReadingPlanMonthCalendar';
export { ReadingPlanDayGrid, DEFAULT_READING_PLAN_DAY_GRID_LABELS } from './components/ReadingPlans/ReadingPlanDayGrid';
export type { ReadingPlanDayGridProps, ReadingPlanDayGridLabels } from './components/ReadingPlans/ReadingPlanDayGrid';
export { ReadingPlanLibrary, DEFAULT_READING_PLAN_LIBRARY_LABELS } from './components/ReadingPlans/ReadingPlanLibrary';
export type { ReadingPlanLibraryProps, ReadingPlanLibraryLabels } from './components/ReadingPlans/ReadingPlanLibrary';
export { WeekdayPicker, DEFAULT_WEEKDAY_PICKER_LABELS, DEFAULT_WEEKDAY_NAMES } from './components/ReadingPlans/WeekdayPicker';
export type { WeekdayPickerProps, WeekdayPickerLabels } from './components/ReadingPlans/WeekdayPicker';
export { ReadingPlanDayEditor, DEFAULT_READING_PLAN_DAY_EDITOR_LABELS } from './components/ReadingPlans/ReadingPlanDayEditor';
export type { ReadingPlanDayEditorProps, ReadingPlanDayEditorLabels } from './components/ReadingPlans/ReadingPlanDayEditor';
export { ReadingPlanGuidedBuilder, DEFAULT_READING_PLAN_GUIDED_BUILDER_LABELS } from './components/ReadingPlans/ReadingPlanGuidedBuilder';
export type { ReadingPlanGuidedBuilderProps, ReadingPlanGuidedBuilderLabels, GuidedStep } from './components/ReadingPlans/ReadingPlanGuidedBuilder';
export { ReadingPlanDayListInput, DEFAULT_READING_PLAN_DAY_LIST_INPUT_LABELS } from './components/ReadingPlans/ReadingPlanDayListInput';
export type { ReadingPlanDayListInputProps, ReadingPlanDayListInputLabels } from './components/ReadingPlans/ReadingPlanDayListInput';
export { DEFAULT_GUIDED_CHOICES, PLAN_GROUPS, buildGuidedPlan } from './components/ReadingPlans/planBuilderModel';
export type { GuidedChoices, GroupKey, PickItem, GuidedProblem } from './components/ReadingPlans/planBuilderModel';

// Direction primitives (task 0076): UI direction provider + hooks, isolated runs, content containers.
export {
  DirectionProvider,
  useDirection,
  useIsRtl,
  useUiLocale,
  Bdi,
  ContentDir,
  resolveContentDir,
} from './components/Direction';
export type {
  DirectionContextValue,
  DirectionProviderProps,
  BdiProps,
  ContentDirProps,
  ContentDirOverride,
} from './components/Direction';

// App host surfaces (task 0080).
export {
  AppBadge, AppRail, AppTileGrid, AppSheet, AppSwitchButton, aggregateBadge, AppStage,
  DEFAULT_APP_RAIL_LABELS, DEFAULT_APP_TILE_GRID_LABELS,
  AppsPreferences, DEFAULT_APPS_PREFERENCES_LABELS,
} from './components/apps';
export type {
  AppBadgeProps, AppRailProps, AppRailLabels, AppTileGridProps, AppTileGridLabels,
  AppSheetProps, AppSwitchButtonProps, AppStageProps, AppStageApp,
  AppNavBadge, AppNavEntry,
  AppsPreferencesProps, AppsPreferencesLabels, AppsPreferencesItem, AppsPreferencesMode,
} from './components/apps';
export {
  SignUpForm, RecoveryCodeStep, SignInForm, RecoverForm, AccountPanel, ChangePasswordForm, PrivacyPanel, SyncStatusBadge,
  IdentityPanel, ModeSetting, SyncWritingSetting, RestoreForm, StartOverForm, RecentlyDeleted, ItemHistory, Activity, SyncPausedBanner,
  ConfirmDeletesDialog, diffLines,
  DEFAULT_IDENTITY_LABELS, DEFAULT_MODE_LABELS, DEFAULT_SYNC_WRITING_LABELS, DEFAULT_START_OVER_LABELS, DEFAULT_RESTORE_LABELS,
  DEFAULT_RECENTLY_DELETED_LABELS, DEFAULT_ITEM_HISTORY_LABELS, DEFAULT_ACTIVITY_LABELS, DEFAULT_SYNC_PAUSED_LABELS,
  DEFAULT_CONFIRM_DELETES_LABELS,
  DEFAULT_SIGN_UP_LABELS, DEFAULT_RECOVERY_CODE_LABELS, DEFAULT_SIGN_IN_LABELS, DEFAULT_RECOVER_LABELS,
  DEFAULT_ACCOUNT_PANEL_LABELS, DEFAULT_CHANGE_PASSWORD_LABELS, DEFAULT_PRIVACY_LABELS, DEFAULT_SYNC_STATUS_LABELS,
} from './components/Account';
export type * from './components/Account/types';

// Stock controls: dialog, message box, checkbox/radio, tabs, progress bar, notice (lists, links: CSS only).
export { Dialog, DEFAULT_DIALOG_LABELS } from './components/Dialog';
export type { DialogProps, DialogLabels } from './components/Dialog';
export { MessageBox } from './components/MessageBox';
export type { MessageBoxProps } from './components/MessageBox';
export { Checkbox, Radio } from './components/Checkbox';
export type { CheckboxProps, RadioProps } from './components/Checkbox';
export { Tabs, tabPanelProps } from './components/Tabs';
export type { TabsProps, TabItem } from './components/Tabs';
export { AppPage } from './components/AppPage';
export type { AppPageProps } from './components/AppPage';
export { SegmentedControl } from './components/SegmentedControl';
export type { SegmentedControlProps, SegmentedOption } from './components/SegmentedControl';
export { ProgressBar } from './components/ProgressBar';
export type { ProgressBarProps } from './components/ProgressBar';
export { ProgressRing } from './components/ProgressRing';
export type { ProgressRingProps } from './components/ProgressRing';
export { ProgressTile, ProgressTiles } from './components/ProgressTile';
export type { ProgressTileProps, ProgressTilesProps, ProgressTileTone } from './components/ProgressTile';
export { Notice } from './components/Notice';
export type { NoticeProps } from './components/Notice';
