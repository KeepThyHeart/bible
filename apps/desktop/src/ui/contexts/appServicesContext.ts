/**
 * The React context behind `<ContextProvider>`, alone in its file with type-only imports on purpose. In development a
 * hot update re-runs a changed module and the modules that import it. `ContextProvider.tsx` imports the i18n service
 * (so also the catalogs and shared packages); a context created there would be created again, and components using
 * the new one would find no provider ("useAppServices must be used inside <ContextProvider>"). Keep it that way.
 */
import { createContext } from 'react';
import type { ICommandRegistry } from '../services/ICommandRegistry';
import type { IWhenContextService } from '../services/IWhenContextService';
import type { IKeybindingService } from '../services/IKeybindingService';
import type { II18nService } from '../services/II18nService';

export interface AppServices {
  registry: ICommandRegistry;
  whenContext: IWhenContextService;
  keybindings: IKeybindingService;
  i18n: II18nService;
}

export const AppServicesContext = createContext<AppServices | null>(null);
