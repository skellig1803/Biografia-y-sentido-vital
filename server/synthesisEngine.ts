import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { reportDeveloperError, classifyErrorCategory } from '../lib/errorLogger.js';
import {
  resolveGeminiTextModels,
  isModelUnavailableError,
  markModelUnavailable,
  getThinkingLevelForModel,
} from '../lib/aiModelResolver.js';
import {
  SynthesisFallbackInput,
} from '../src/utils/comprehensiveSynthesisFallback.js';

dotenv.config();

export function getResolvedApiKey(): string | null {
  const rawKey =
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GENAI_API_KEY ||
    process.env.GEMINI_KEY ||
    process.env.VITE_GEMINI_API_KEY ||
    process.env.gemini_api_key ||
    '';
  const cleanKey = rawKey.trim().replace(/^["']|["']$/g, '');
  return cleanKey.length > 5 ? cleanKey : null;
}

export function getResolvedDeepSeekApiKey(): string | null {
  const rawKey =
    process.env.DEEPSEEK_API_KEY ||
    process.env.DEEPSEEK_KEY ||
    process.env.DEEP_SEEK_API_KEY ||
    '';
  const cleanKey = rawKey.trim().replace(/^["']|["']$/g, '');
  return cleanKey.length > 5 ? cleanKey : null;
}

let geminiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI | null {
  const apiKey = getResolvedApiKey();
  if (!apiKey) {
    return null;
  }
  if (!geminiClient) {
    geminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return geminiClient;
}

function withTimeout<T>(promise: Promise<T>, ms: number, errorMsg: string): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(errorMsg)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

async function generateWithDeepSeek(
  prompt: string,
  systemInstruction: string,
  timeoutMs = 14000
): Promise<string | null> {
  const apiKey = getResolvedDeepSeekApiKey();
  if (!apiKey) return null;

  const baseUrl = process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com';
  const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'deepseek-chat',
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: prompt },
        ],
        temperature: 0.7,
        max_tokens: 2400,
        stream: false,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      if (response.status === 401 || response.status === 403) {
        throw new Error(`Clave DEEPSEEK_API_KEY inválida o sin autorización (HTTP ${response.status}): ${errorText}`);
      }
      throw new Error(`DeepSeek API HTTP ${response.status}: ${errorText}`);
    }

    const responseData: any = await response.json();
    const outputText = responseData?.choices?.[0]?.message?.content;
    return outputText ? outputText.trim() : null;
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error(`Timeout de ${Math.round(timeoutMs / 1000)}s excedido en DeepSeek`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function isReadingComplete(text: string, finishReason?: string): { complete: boolean; reason?: string } {
  if (!text || typeof text !== 'string') {
    return { complete: false, reason: 'Texto vacío' };
  }
  const clean = text.trim();
  if (clean.length < 800) {
    return { complete: false, reason: `Longitud insuficiente (${clean.length} caracteres)` };
  }
  if (finishReason === 'MAX_TOKENS') {
    return { complete: false, reason: 'El modelo alcanzó el límite máximo de tokens (MAX_TOKENS)' };
  }

  const hasSec1 = clean.includes('1.') || clean.includes('Esencia Biográfica');
  const hasSec2 = clean.includes('2.') || clean.includes('Brújula') || clean.includes('Brujula');
  const hasSec3 = clean.includes('3.') || clean.includes('Clima Vital') || clean.includes('Año de Vida');
  const hasSec4 =
    clean.includes('4.') ||
    clean.includes('Cualidad') ||
    clean.includes('Sinastría') ||
    clean.includes('Sinastria') ||
    clean.includes('Beneficios') ||
    clean.includes('Tránsitos') ||
    clean.includes('Transitos');

  if (!hasSec1 || !hasSec2 || !hasSec3 || !hasSec4) {
    return { complete: false, reason: 'Falta alguna de las 4 secciones estructurales' };
  }

  return { complete: true };
}

export async function generateSynthesisReading(body: any): Promise<{
  success: boolean;
  reading?: string;
  source?: 'ai' | 'none';
  error?: string;
  errorCategory?: string;
  creditConsumed?: boolean;
}> {
  const {
    name,
    exactAgeFormatted,
    sunSign,
    moonSign,
    ascendantSign,
    septenioCode,
    nodalAxisCode,
    profectionCode,
    natalAspectCodes,
    natalPlanetsSummary,
    transitHouseActivations,
    transitCodes,
    transitDetailedList,
    activeTransitsRaw,
    lunarNodesDetail,
    currentSkyPositions,
    todayDate,
    currentSeptenio,
    lunarNodes,
    yearOfLife,
    aspects,
    houses,
    planets,
    activeTransits,
    currentTransits,
    isRegeneration,
    regenerationCount,
    selectedLifeAreas,
    vitalQuestion,
  } = body || {};

  const safeLifeAreas = Array.isArray(selectedLifeAreas)
    ? selectedLifeAreas
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim().slice(0, 120))
        .slice(0, 3)
    : [];
  const safeVitalQuestion =
    typeof vitalQuestion === 'string' ? vitalQuestion.trim().slice(0, 300) : '';

  const septenioStr =
    septenioCode ||
    (currentSeptenio
      ? `${currentSeptenio.number}° Septenio (${currentSeptenio.ageRange}) - ${currentSeptenio.archetypalTitle} [${currentSeptenio.planetarySphere}]`
      : 'Septenio actual');

  const nodesStr =
    nodalAxisCode ||
    (lunarNodes
      ? `NN en ${lunarNodes.northNode?.sign} (C${lunarNodes.northNode?.house}) / NS en ${lunarNodes.southNode?.sign} (C${lunarNodes.southNode?.house})`
      : 'Eje Nodal activo');

  const profectionStr =
    profectionCode ||
    (yearOfLife
      ? `Año ${yearOfLife.currentYearOfLife} (Casa ${yearOfLife.profectionHouse} en ${yearOfLife.profectionSign}, Regente: ${yearOfLife.lordOfYear})`
      : 'Casa de profección activa');

  const aspectsStr =
    Array.isArray(natalAspectCodes) && natalAspectCodes.length > 0
      ? natalAspectCodes.slice(0, 6).join('; ')
      : Array.isArray(aspects) && aspects.length > 0
      ? aspects.slice(0, 6).map((a: any) => `${a.planet1?.name || ''} ${a.symbol || ''} ${a.planet2?.name || ''} (${(a.orb ?? 0).toFixed?.(1) || 0}°)`).join('; ')
      : 'Aspectos natales calculados';

  const detailedTransitsStr =
    Array.isArray(transitDetailedList) && transitDetailedList.length > 0
      ? transitDetailedList.join('\n')
      : Array.isArray(transitCodes) && transitCodes.length > 0
      ? transitCodes.slice(0, 5).join('; ')
      : Array.isArray(activeTransits) && activeTransits.length > 0
      ? activeTransits.slice(0, 5).map((t: any) => `Tr-${t.transitPlanet?.name || t.name} -> Nat-${t.natalPlanet?.name || ''} (${(t.orb ?? 0).toFixed?.(1) || 0}°)`).join('; ')
      : 'Tránsitos activos del cielo';

  const fallbackData: SynthesisFallbackInput = {
    name,
    exactAgeFormatted,
    sunSign,
    moonSign,
    ascendantSign,
    septenioCode: septenioStr,
    nodalAxisCode: nodesStr,
    lunarNodesDetail,
    profectionCode: profectionStr,
    natalAspectCodes: Array.isArray(natalAspectCodes) ? natalAspectCodes : undefined,
    natalPlanetsSummary,
    transitHouseActivations: Array.isArray(transitHouseActivations) ? transitHouseActivations : undefined,
    transitCodes: Array.isArray(transitCodes) ? transitCodes : undefined,
    transitDetailedList: Array.isArray(transitDetailedList) ? transitDetailedList : undefined,
    currentSkyPositions,
    todayDate,
    activeTransitsRaw: Array.isArray(activeTransitsRaw) ? activeTransitsRaw : undefined,
    currentSeptenio,
    yearOfLife,
    lunarNodes,
    planets,
    houses,
    aspects,
    currentTransits,
  };

  const ai = getGeminiClient();
  const hasDeepSeek = Boolean(getResolvedDeepSeekApiKey());
  if (!ai && !hasDeepSeek) {
    const errorMsg = 'No hay claves de API de IA configuradas en el entorno (GEMINI_API_KEY o DEEPSEEK_API_KEY).';
    console.warn(`[Synthesis] ${errorMsg}`);
    await reportDeveloperError({
      category: 'NO_AI_KEYS_CONFIGURED',
      error: errorMsg,
      model: 'none',
      customMessage: 'El usuario intentó generar la síntesis biográfica pero no hay GEMINI_API_KEY ni DEEPSEEK_API_KEY configuradas.',
      context: { consultante: name, edad: exactAgeFormatted },
    });
    return {
      success: false,
      reading: '',
      error: 'El servicio de Inteligencia Artificial no está configurado temporalmente. Tu crédito NO ha sido consumido y tu saldo permanece intacto.',
      errorCategory: 'NO_AI_KEYS_CONFIGURED',
      creditConsumed: false,
    };
  }

  const regenNote = isRegeneration
    ? `\nREGENERACIÓN (Perspectiva #${regenerationCount || 2}): Aporta un prisma interpretativo renovado, fresco y complementario. Indaga en matices anímicos inéditos, polaridades de sombra a integrar, vocación profunda y prácticas vitales concretas según Steiner y Lievegoed.`
    : '';

  // Rich data formatting for prompt
  const septenioContext = currentSeptenio
    ? `- Septenio: ${currentSeptenio.number}° Septenio (${currentSeptenio.ageRange}), «${currentSeptenio.archetypalTitle}»
- Fase: ${currentSeptenio.phase} | Esfera: ${currentSeptenio.planetarySphere}
- Progreso en el ciclo de 7 años: ${currentSeptenio.progressPct}%
- Pregunta Arquetípica del Alma: "${currentSeptenio.coreQuestion}"
- Concepto de Rudolf Steiner: ${currentSeptenio.steinerConcept}
- Retos Evolutivos de esta Edad: ${(currentSeptenio.ageSpecificChallenges || []).join('; ')}`
    : `- Septenio: ${septenioStr}`;

  const resolvedLunarNodes = lunarNodes || (lunarNodesDetail ? {
    northNode: {
      sign: lunarNodesDetail.northSign,
      house: lunarNodesDetail.northHouse,
      dharmaDirection: lunarNodesDetail.dharmaDirection,
      soulLesson: lunarNodesDetail.soulLesson,
      evolutionaryAction: lunarNodesDetail.evolutionaryAction,
      strengthsToCultivate: lunarNodesDetail.strengthsToCultivate,
    },
    southNode: {
      sign: lunarNodesDetail.southSign,
      house: lunarNodesDetail.southHouse,
      pastLifeGifts: lunarNodesDetail.pastLifeGifts,
      comfortZoneTrap: lunarNodesDetail.comfortZoneTrap,
      patternsToRelease: lunarNodesDetail.patternsToRelease,
    },
    nodalCycle: {
      cycleMeaning: lunarNodesDetail.cycleMeaning,
      nextNodalReturnAge: lunarNodesDetail.nextNodalReturnAge,
    },
  } : null);

  const nodesContext = resolvedLunarNodes
    ? `- Nodo Norte: en ${resolvedLunarNodes.northNode?.sign}${resolvedLunarNodes.northNode?.house ? ` (Casa ${resolvedLunarNodes.northNode.house})` : ''}
  * Dirección de Dharma: ${resolvedLunarNodes.northNode?.dharmaDirection || ''}
  * Lección del Alma: ${resolvedLunarNodes.northNode?.soulLesson || ''}
  * Acción Concreta: ${resolvedLunarNodes.northNode?.evolutionaryAction || ''}
  * Fortalezas a cultivar: ${(resolvedLunarNodes.northNode?.strengthsToCultivate || []).join(', ')}
- Nodo Sur: en ${resolvedLunarNodes.southNode?.sign}${resolvedLunarNodes.southNode?.house ? ` (Casa ${resolvedLunarNodes.southNode.house})` : ''}
  * Dones innatos del pasado: ${resolvedLunarNodes.southNode?.pastLifeGifts || ''}
  * Trampa de inercia y confort: ${resolvedLunarNodes.southNode?.comfortZoneTrap || ''}
  * Patrones automáticos a soltar: ${(resolvedLunarNodes.southNode?.patternsToRelease || []).join(', ')}
- Ciclo Nodal: ${resolvedLunarNodes.nodalCycle?.cycleMeaning || ''}${resolvedLunarNodes.nodalCycle?.nextNodalReturnAge ? ` (Próximo retorno nodal a los ${resolvedLunarNodes.nodalCycle.nextNodalReturnAge} años)` : ''}`
    : `- Eje Nodal: ${nodesStr}`;

  const profectionContext = yearOfLife
    ? `- Año de Vida: Año ${yearOfLife.currentYearOfLife} (${yearOfLife.completedYears} años cumplidos)
- Profección Helenística: Casa ${yearOfLife.profectionHouse} en ${yearOfLife.profectionSign}
- Regente del Año (Señor del Año): ${yearOfLife.lordOfYear}
- Tema Central del Año: ${yearOfLife.annualCoreTheme}
- Clima y Energía Antroposófica: ${yearOfLife.anthroposophicYearEnergy}
- Directivas Clave del Año: ${(yearOfLife.keyDirectives || []).join('; ')}
- Recomendaciones Prácticas: ${(yearOfLife.vitalRecommendations || []).join('; ')}`
    : `- Profección anual: ${profectionStr}`;

  const systemInstruction = `Eres un sabio biógrafo antroposófico (siguiendo las enseñanzas de Rudolf Steiner y Bernard Lievegoed) y astrólogo humanista. Redacta análisis biográficos profundos, vivenciales, cálidos y transformadores.
REGLA CRÍTICA DE INTEGRIDAD: Debes redactar y concluir de forma completa y exhaustiva cada una de las 4 secciones solicitadas sin dejar ideas truncadas ni oraciones a medias en Markdown bien estructurado. Prohibido mencionar siglas técnicas o metáforas de ingeniería como "EGM", "Elefante" o "Pez Dorado" al lector final; expresa estos ritmos únicamente en lenguaje antroposófico y humano natural.

EQUILIBRIO ENTRE RITMOS BIOGRÁFICOS:
- Macro-ritmo (Memoria Profunda del Alma): Las Secciones 1 y 2 articulan la memoria indeleble del alma, los septenios, el eje nodal y los hilos de destino que fundamentan el sentido de coherencia biográfica.
- Micro-ritmo (Presencia Viva de 24h): Las Secciones 3 y 4 abordan el clima anual y la cualidad del día con frescura y ligereza, facilitando el soltar inercias o cargas del pasado y responder al instante presente con discernimiento y sin apegos reactivos.

DIRECTRICES POR SECCIÓN:
- SECCIÓN 1: "## 1. La Esencia Biográfica y el Reto del Septenio Presente":
  1. No hables en generalidades abstractas. Cita e interpreta el septenio específico (${septenioStr}), la pregunta arquetípica de Steiner, el principio biográfico y los retos evolutivos concretos calculados para esta edad.
  2. Conecta todo lo anterior con su tríada natal individual: Sol en ${sunSign}, Luna en ${moonSign} y Ascendente en ${ascendantSign}.
- SECCIÓN 2 (REGLA MANDATORIA): "## 2. La Brújula del Alma: El Eje de los Nodos Lunares":
  1. PERSONALIZACIÓN OBLIGATORIA: Queda terminantemente prohibido hablar en generalidades o descripciones abstractas. Debes interpretar de forma explícita y profunda los signos y casas exactos del Nodo Norte y Nodo Sur de ${name}.
  2. NODO SUR (PASADO): Detalla los dones y facilidades innatas traídas, pero advierte con claridad sobre la trampa de comodidad, inercia o patrones automáticos a trascender en este signo y casa específicos.
  3. NODO NORTE (DHARMA): Detalla el vector de crecimiento, la lección esencial del alma, las acciones evolutivas concretas y las fortalezas que debe desplegar conscientemente en este signo y casa.
  4. INTEGRACIÓN: Explica cómo poner la sabiduría del Nodo Sur al servicio del destino trazado por el Nodo Norte y su sincronía con el ciclo nodal.
- SECCIÓN 3: "## 3. El Clima Vital del Año de Vida Actual":
  1. Cita e integra el año de vida, la casa de profección, el signo y el Regente del Año.
  2. Desarrolla el Tema Central del Año y la energía antroposófica calculados para el consultante.
  3. Expón las directivas prioritarias y recomendaciones prácticas calculadas para modular la energía de este año, articulándolas con sus aspectos natales destacados.
- SECCIÓN 4 (REGLA MANDATORIA): "## 4. Cualidad del Día: Tránsitos en Sinastría con tu Carta Natal":
  1. INTERPRETACIÓN DE SINASTRÍA INDIVIDUAL: Esta sección NO debe ser genérica ni plantilla. Debe interpretar de forma explícita la SINASTRÍA del cielo de hoy sobre la carta natal de ${name}. Toma en cuenta exactamente qué planetas del cielo están contactando a qué planetas natales y activando qué casas de su mapa personal.
  2. SÍNTESIS APLICADA A SU DÍA: Sintetiza el significado vivencial de esos contactos celestes aplicados a sus actividades diarias:
     - Qué energías de su carta natal (planetas y casas) se encuentran activadas hoy.
     - BENEFICIOS EN TUS ACTIVIDADES DIARIAS: Detalla los beneficios y facilidades concretas en la vida real (ej: si Mercurio está armónico, especificar negocios, acuerdos, comunicación clara, trámites o pensamiento lógico; si Venus, alianzas y relaciones; si Marte, empuje y toma de decisiones).
     - POSIBLES CONFLICTOS: Advierte sobre los posibles roces y riesgos psicológicos o prácticos en la jornada (ej: si Sol o Marte tensan a Júpiter, advertir sobre la probabilidad a exagerar, sobreestimar fuerzas o prometer de más; recomendando mantener la calma, la sensatez y evitar reacciones con prisa).
     - CONSEJO PRÁCTICO: Una recomendación clara, accionable y aplicable a su jornada (soltando el apego a fricciones pasajeras para vivir el día presente con lucidez y fluidez).
  3. DIFERENCIACIÓN TOTAL: Dos personas con configuraciones planetarias distintas DEBEN recibir respuestas totalmente diferentes. La interpretación debe pertenecer exclusivamente a la sinastría de los tránsitos de hoy con los planetas y casas natales de esta persona.
  4. ESTILO Y EXTENSIÓN: Tono coloquial, cálido, vivencial y aterrizado (120-170 palabras, aproximadamente 1 minuto de lectura). Sin viñetas mecánicas ni menciones a audio o micrófonos.`;

  const prompt = `Consultante: ${name || 'Consultante'} (${exactAgeFormatted || 'Edad actual'}).

DATOS YA OBTENIDOS EN LAS OTRAS PESTAÑAS DE LA APLICACIÓN:
[PESTAÑA 1 - SEPTENIOS]:
${septenioContext}

[PESTAÑA 2 - NODOS LUNARES]:
${nodesContext}

[PESTAÑA 3 - AÑO DE VIDA Y PROFECCIONES]:
${profectionContext}

[CARTA NATAL BASE]:
- Sol en ${sunSign || 'N/A'}, Luna en ${moonSign || 'N/A'}, Ascendente en ${ascendantSign || 'N/A'}.
${natalPlanetsSummary ? `- Posiciones natales clave: ${natalPlanetsSummary}.` : ''}
- Aspectos natales destacados: ${aspectsStr}.

[PESTAÑA 4 - SINASTRÍA DE TRÁNSITOS DE HOY CON LA CARTA NATAL]:
- Contactos celestes activos sobre sus planetas natales:
${detailedTransitsStr}
${transitHouseActivations && Array.isArray(transitHouseActivations) && transitHouseActivations.length > 0 ? `- Áreas natales (casas) activadas hoy por el cielo:\n${transitHouseActivations.join('\n')}\n` : ''}
${currentSkyPositions ? `Posiciones del cielo de hoy: ${currentSkyPositions}.` : ''}${regenNote}
${
  safeLifeAreas.length > 0 || safeVitalQuestion
    ? `\n[CONTEXTO PERSONAL DEL CONSULTANTE (OPCIONAL)]:
${safeLifeAreas.length > 0 ? `- Áreas vitales (casas) elegidas para enfocar la lectura: ${safeLifeAreas.join('; ')}.` : ''}
${safeVitalQuestion ? `- Pregunta o momento actual expresado por el consultante: "${safeVitalQuestion}".` : ''}
Integra con respeto y tono reflexivo (sin promesas ni tono prescriptivo) estas áreas y pregunta a lo largo de la lectura.\n`
    : ''
}
REQUISITO FUNDAMENTAL:
Sintetiza e integra en una narrativa biográfica continua y profunda los datos YA CALCULADOS arriba. No uses respuestas genéricas.
Escribe la guía biográfica integral abarcando obligatoriamente las 4 secciones numeradas de principio a fin:
## 1. La Esencia Biográfica y el Reto del Septenio Presente
## 2. La Brújula del Alma: El Eje de los Nodos Lunares
## 3. El Clima Vital del Año de Vida Actual
## 4. Cualidad del Día: Tránsitos en Sinastría con tu Carta Natal`;

  // Presupuesto estricto total < 44s para responder siempre con JSON limpio antes del límite de 60s de Vercel
  const requestStartMs = Date.now();
  const GLOBAL_DEADLINE_MS = 44_000;
  const DEEPSEEK_RESERVE_MS = hasDeepSeek ? 14_000 : 0;
  const remainingMs = () => GLOBAL_DEADLINE_MS - (Date.now() - requestStartMs);

  const failedAttempts: Array<{ model: string; error: string; category: string }> = [];

  if (ai) {
    const uniqueModelNames = await resolveGeminiTextModels(ai);
    // Máximo 2 intentos de Gemini para evitar encadenar timeouts hasta matar la función serverless
    const maxGeminiAttempts = hasDeepSeek ? 2 : 3;
    const candidateList = uniqueModelNames.slice(0, maxGeminiAttempts);

    for (let idx = 0; idx < candidateList.length; idx++) {
      const modelName = candidateList[idx];
      const geminiBudgetLeft = remainingMs() - DEEPSEEK_RESERVE_MS;
      if (geminiBudgetLeft < 5000) {
        console.warn(`[Synthesis] Presupuesto de Gemini agotado (${geminiBudgetLeft}ms restantes); saltando a respaldo.`);
        break;
      }
      const perAttemptCap = idx === 0 ? 20_000 : 12_000;
      const timeoutMs = Math.min(perAttemptCap, geminiBudgetLeft);
      const controller = new AbortController();
      const abortTimer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const thinkingLevel = getThinkingLevelForModel(modelName, false);
        console.log(`[Synthesis] Intentando con modelo: ${modelName} (thinking=${thinkingLevel ?? 'default'}, timeout ${timeoutMs}ms, restante total ${remainingMs()}ms)`);
        const interactionPayload: Record<string, any> = {
          model: modelName,
          system_instruction: systemInstruction,
          input: prompt,
          store: false,
        };
        if (thinkingLevel) {
          interactionPayload.generation_config = { thinking_level: thinkingLevel };
        }
        const interaction = await withTimeout(
          ai.interactions.create(interactionPayload as any, { signal: controller.signal }),
          timeoutMs,
          `Timeout de ${Math.round(timeoutMs / 1000)}s excedido en ${modelName}`
        );

        const text = interaction.output_text || '';
        const finishReason = interaction.status === 'incomplete' ? 'MAX_TOKENS' : undefined;
        const validation = isReadingComplete(text, finishReason);

        if (validation.complete) {
          const readingText = text.trim();
          console.log(`[Synthesis] Generación exitosa con ${modelName} (${readingText.length} caracteres, ${Date.now() - requestStartMs}ms)`);
          return {
            success: true,
            reading: readingText,
            source: 'ai',
            creditConsumed: true,
          };
        } else {
          const incompleteMsg = `Modelo ${modelName} retornó texto incompleto: ${validation.reason}`;
          console.warn(`[Synthesis] ${incompleteMsg}`);
          failedAttempts.push({
            model: modelName,
            error: incompleteMsg,
            category: 'AI_RESPONSE_INCOMPLETE',
          });
        }
      } catch (err: any) {
        const errorMsg = err?.name === 'AbortError' || err?.name === 'APIUserAbortError'
          ? `Timeout de ${Math.round(timeoutMs / 1000)}s excedido en ${modelName}`
          : err?.message || String(err);
        if (isModelUnavailableError(err)) {
          markModelUnavailable(modelName);
        }
        console.warn(`[Synthesis] Error o timeout con ${modelName}:`, errorMsg);
        failedAttempts.push({
          model: modelName,
          error: errorMsg,
          category: classifyErrorCategory(err, modelName),
        });
      } finally {
        clearTimeout(abortTimer);
      }
    }
  }

  // DeepSeek AI fallback if Gemini was unavailable, timed out or unconfigured
  if (hasDeepSeek && remainingMs() >= 6000) {
    try {
      const dsTimeout = Math.min(16_000, Math.max(6000, remainingMs() - 2000));
      console.log(`[Synthesis] Intentando generación con DeepSeek API (timeout ${dsTimeout}ms)...`);
      const deepSeekText = await generateWithDeepSeek(prompt, systemInstruction, dsTimeout);
      if (deepSeekText) {
        const validation = isReadingComplete(deepSeekText);
        if (validation.complete) {
          console.log(`[Synthesis] Generación exitosa con DeepSeek (${deepSeekText.length} caracteres, ${Date.now() - requestStartMs}ms)`);
          return {
            success: true,
            reading: deepSeekText,
            source: 'ai',
            creditConsumed: true,
          };
        } else {
          const incompleteMsg = `Respuesta de DeepSeek incompleta: ${validation.reason}`;
          console.warn(`[Synthesis] ${incompleteMsg}`);
          failedAttempts.push({
            model: 'deepseek-chat',
            error: incompleteMsg,
            category: 'AI_RESPONSE_INCOMPLETE',
          });
        }
      }
    } catch (deepSeekErr: any) {
      const deepSeekMsg = deepSeekErr?.message || String(deepSeekErr);
      console.warn('[Synthesis] Error o timeout con DeepSeek:', deepSeekMsg);
      failedAttempts.push({
        model: 'deepseek-chat',
        error: deepSeekMsg,
        category: classifyErrorCategory(deepSeekErr, 'deepseek'),
      });
    }
  }

  // NO contingency reading: report to developer with bounded timeout and notify user cleanly
  const primaryCategory = failedAttempts[0]?.category || 'AI_SERVICE_UNAVAILABLE';
  const summaryError = failedAttempts.map((f) => `[${f.model}: ${f.error}]`).join(' | ');

  console.error(`[Synthesis] Ningún modelo de IA pudo completar la síntesis (${Date.now() - requestStartMs}ms): ${summaryError}`);

  await withTimeout(
    reportDeveloperError({
      category: primaryCategory,
      error: summaryError || 'Fallo general de generación IA en síntesis',
      model: failedAttempts[0]?.model || (ai ? 'gemini-3.5-flash-lite' : 'deepseek-chat'),
      customMessage: `Fallo al generar síntesis para el consultante "${name || 'N/A'}". Ningún modelo de IA pudo entregar la lectura requerida.`,
      context: {
        consultante: name,
        edad: exactAgeFormatted,
        intentos: failedAttempts,
      },
    }),
    2500,
    'reportDeveloperError timeout'
  ).catch(() => {});

  return {
    success: false,
    reading: '',
    error:
      'El servicio de Inteligencia Artificial no pudo completar la lectura en este momento (tiempo de espera o saturación temporal). Tu crédito NO ha sido consumido y tu saldo permanece intacto. Por favor, reintenta en unos instantes.',
    errorCategory: primaryCategory,
    creditConsumed: false,
  };
}
