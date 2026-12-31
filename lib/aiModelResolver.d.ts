export const DEFAULT_TEXT_FALLBACK_MODELS: string[];
export const DEFAULT_TTS_FALLBACK_MODELS: string[];

export function markModelUnavailable(modelName: string): void;
export function isModelUnavailableError(err: unknown): boolean;
export function resolveGeminiTextModels(client?: any): Promise<string[]>;
export function resolveGeminiTtsModels(client?: any): Promise<string[]>;
export function getThinkingLevelForModel(
  modelName: string,
  preferMinimal?: boolean
): 'minimal' | 'low' | undefined;
export function getAiModelResolverStatus(): {
  cachedAt: string | null;
  textModels: string[];
  ttsModels: string[];
  temporarilyBlocked: Array<{ model: string; until: string }>;
};
