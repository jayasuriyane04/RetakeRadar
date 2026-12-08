import Resolver from '@forge/resolver';
import { CORE_VERSION } from './core/index.js';

const resolver = new Resolver();

resolver.define('health', () => ({ ok: true, core: CORE_VERSION }));

export const handler = resolver.getDefinitions();
