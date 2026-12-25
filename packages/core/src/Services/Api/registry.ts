import type { ServiceContext } from './ServiceContext';
import { BibleService } from './bible/BibleService';
import { CommentaryService } from './commentary/CommentaryService';
import { DictionaryService } from './dictionary/DictionaryService';
import { InterlinearReadService } from './interlinear/InterlinearReadService';
import { StrongsService } from './interlinear/StrongsService';
import { CrossRefService } from './xref/CrossRefService';
import { TopicalService } from './topical/TopicalService';
import { TagGraphService } from './taggraph/TagGraphService';
import { StudyOverviewService } from './study/StudyOverviewService';
import { ModuleListService } from './modules/ModuleListService';
import { WordStudyFacade, type WordStudyFacadeOptions } from './wordstudy/WordStudyFacade';
import { QuizContentService, type QuizContentOptions } from './quiz/QuizContentService';
import { TimelineService } from './timeline/TimelineService';
import { XrefGraphFacade } from './xrefgraph/XrefGraphFacade';
import { SearchApiService } from './search/SearchApiService';
import { ServiceError } from './ServiceError';
import type { IQuizRepository } from '../../Data/Repositories/IQuizRepository';

/** Every core service group, as one object (the phone worker dispatches on its keys). */
export interface Services {
  bible: BibleService;
  commentary: CommentaryService;
  dictionary: DictionaryService;
  interlinear: InterlinearReadService;
  strongs: StrongsService;
  xref: CrossRefService;
  topical: TopicalService;
  tagGraph: TagGraphService;
  studyOverview: StudyOverviewService;
  modules: ModuleListService;
  wordStudy: WordStudyFacade;
  quiz: QuizContentService;
  timeline: TimelineService;
  xrefGraph: XrefGraphFacade;
  /** Keyword and Strong's search; only hosts that pass `extras.search` have it (the phone worker). */
  search: SearchApiService;
}

/** Host-specific construction options for the services whose behaviour differs per host. */
export interface ServiceExtras {
  wordStudy?: WordStudyFacadeOptions;
  quiz?: QuizContentOptions;
  search?: SearchApiService;
}

/**
 * Builds every service group over one context, lazily: a group is constructed on first access,
 * so a host that never touches (say) the timeline never needs its module source.
 */
export function createServices(ctx: ServiceContext, extras: ServiceExtras = {}): Services {
  const cache: Partial<Services> = {};
  const lazy = <K extends keyof Services>(key: K, make: () => Services[K]): Services[K] =>
    (cache[key] ??= make());

  return {
    get bible() { return lazy('bible', () => new BibleService(ctx)); },
    get commentary() { return lazy('commentary', () => new CommentaryService(ctx)); },
    get dictionary() { return lazy('dictionary', () => new DictionaryService(ctx)); },
    get interlinear() { return lazy('interlinear', () => new InterlinearReadService(ctx)); },
    get strongs() { return lazy('strongs', () => new StrongsService(ctx)); },
    get xref() { return lazy('xref', () => new CrossRefService(ctx)); },
    get topical() { return lazy('topical', () => new TopicalService(ctx)); },
    get tagGraph() { return lazy('tagGraph', () => new TagGraphService(ctx)); },
    get studyOverview() { return lazy('studyOverview', () => new StudyOverviewService(ctx)); },
    get modules() { return lazy('modules', () => new ModuleListService(ctx, ctx.site)); },
    get wordStudy() { return lazy('wordStudy', () => WordStudyFacade.fromContext(ctx, extras.wordStudy)); },
    get quiz() {
      return lazy('quiz', () => new QuizContentService(() => {
        const repos: IQuizRepository[] = [];
        for (const m of ctx.modules.list('quiz')) {
          const abbr = m.abbreviation || m.getAbbreviation();
          const repo = abbr ? ctx.modules.repo('quiz', abbr) : null;
          if (repo) repos.push(repo);
        }
        return repos;
      }, extras.quiz));
    },
    get timeline() { return lazy('timeline', () => new TimelineService(ctx)); },
    get xrefGraph() { return lazy('xrefGraph', () => new XrefGraphFacade(ctx)); },
    get search() {
      return lazy('search', () => {
        if (!extras.search) throw new ServiceError('unavailable', 'Search not available');
        return extras.search;
      });
    },
  };
}
