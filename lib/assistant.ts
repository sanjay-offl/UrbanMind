import {
  categories,
  filterRequests,
  hotspots,
  kpis,
  priorityProjects,
  stateRollups,
  type GeoFilter,
} from './analytics';
import {
  SECTOR_ACTIONS,
  TIER_THRESHOLDS,
  datasetMeta,
  languageName,
  resolveGeo,
  states,
  type CivicRequest,
} from './civic-data';

export interface AssistantTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AssistantAnswer {
  reply: string;
  provider: 'google' | 'rules-based';
  model: string;
  scope: string;
  note: string | null;
  latency_ms: number;
}

export interface AssistantGenerationInput {
  message: string;
  history: AssistantTurn[];
  context: string;
}

export interface AssistantGenerationResult {
  text: string;
  model: string;
}

function answerFromData(question: string, geo: GeoFilter): string | null {
  const q = question.toLowerCase();
  const rows = filterRequests(geo);
  const scope = resolveGeo(geo).name;
  const meta = datasetMeta();

  if (/\b(how many|count|total|number of)\b/.test(q) && /\b(request|complaint|grievance)/.test(q)) {
    const k = kpis(rows);
    return [
      `The ${scope} corpus holds **${k.total_requests.toLocaleString('en-IN')}** citizen requests.`,
      `- Open: ${k.open_requests.toLocaleString('en-IN')}`,
      `- Critical: ${k.critical_requests.toLocaleString('en-IN')}`,
      `- High: ${k.high_requests.toLocaleString('en-IN')}`,
      `- Resolved or closed: ${k.resolved_requests.toLocaleString('en-IN')} (${Math.round(k.resolution_rate * 100)}%)`,
      `- Median priority score: ${k.median_priority}/100`,
    ].join('\n');
  }

  if (/\b(worst|worst[- ]off|most affected|hardest)\b.*\b(state|states)\b/.test(q)) {
    const byState = new Map<string, CivicRequest[]>();
    for (const row of rows) {
      const stateRows = byState.get(row.state) ?? [];
      stateRows.push(row);
      byState.set(row.state, stateRows);
    }
    const ranked = [...byState]
      .map(([name, stateRows]) => ({
        name,
        requests: stateRows.length,
        avg_score: Math.round(
          (stateRows.reduce((sum, row) => sum + row.priority_score, 0) / stateRows.length) * 10
        ) / 10,
        critical: stateRows.filter((row) => row.priority === 'critical').length,
      }))
      .sort((a, b) => b.avg_score - a.avg_score)
      .slice(0, 6);
    return ranked.length
      ? ranked.map((state, index) =>
          `${index + 1}. **${state.name}** — avg score ${state.avg_score} · ${state.requests.toLocaleString('en-IN')} requests · ${state.critical} critical`
        ).join('\n')
      : `No state-level requests found for ${scope}.`;
  }

  if (/\b(priority|priorit|first|should .* start|shortlist|recommend)/.test(q)) {
    const projects = priorityProjects(rows, 5);
    return projects.length
      ? [
          `Priority projects for ${scope} (scores are calculated by UrbanMind):`,
          ...projects.map((project, index) =>
            `${index + 1}. **${project.project}** — ${project.district}, ${project.state} · score ${project.priority_score} · ${project.complaint_volume} requests · gap ${project.gap_index}/100 · ~${project.affected_population.toLocaleString('en-IN')} affected`
          ),
        ].join('\n')
      : `No priority projects could be derived for ${scope}.`;
  }

  if (/\b(hotspot|cluster|concentrat)/.test(q)) {
    const top = hotspots(rows, 5);
    return top.length
      ? top.map((hotspot, index) =>
          `${index + 1}. **${hotspot.category}** in ${hotspot.district}, ${hotspot.state} · hotspot score ${hotspot.hotspot_score} · ${hotspot.count} requests · radius ~${hotspot.radius_km} km`
        ).join('\n')
      : `No hotspots above threshold for ${scope}.`;
  }

  if (/\b(sector|category|water|road|sanitation|electricity|health|education|safety|agri|environment|transport)\b/.test(q) && /\bwhich|top|most|breakdown|distribut/.test(q)) {
    return categories(rows)
      .map((category) =>
        `- **${category.category}** — ${category.count.toLocaleString('en-IN')} requests (${Math.round(category.share * 100)}%), avg score ${category.avg_score}, ${category.critical} critical`
      )
      .join('\n');
  }

  if (/\b(language|tamil|telugu|kannada|bengali|hindi|marathi|malayalam|tanglish|hinglish)\b/.test(q)) {
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.language, (counts.get(row.language) ?? 0) + 1);
    return [
      `Language coverage for ${scope} (${counts.size} language variants):`,
      ...[...counts]
        .sort((a, b) => b[1] - a[1])
        .map(([code, count]) => `- ${languageName(code)} — ${count.toLocaleString('en-IN')}`),
    ].join('\n');
  }

  if (/\b(state|states)\b/.test(q) && /\b(how many|list|which)\b/.test(q)) {
    const scopedStates = stateRollups(rows);
    const scopedDistricts = new Set(rows.map((row) => row.district)).size;
    return `The ${scope} data covers ${scopedStates.length} states/UTs and ${scopedDistricts} districts.`;
  }

  if (/\b(how|why|explain|methodolog|score|priorit(y|ies))\b.*\b(computed|calculated|works|formula)\b/.test(q)) {
    return [
      'The 0–100 priority score is computed deterministically, not generated by Gemini:',
      '- Severity 24%; infrastructure gap 20%; urgency 16%; affected population 16%',
      '- Complaint frequency 12%; geographic concentration 7%; recency 5%',
      `- Critical >= ${TIER_THRESHOLDS.critical}; High >= ${TIER_THRESHOLDS.high}; Medium >= ${TIER_THRESHOLDS.medium}; otherwise Low`,
    ].join('\n');
  }

  const firstCategory = categories(rows)[0];
  if (firstCategory && /\b(action|fix|solution|remedy|what should)\b/.test(q)) {
    return `For ${firstCategory.category} in ${scope}, the standing action is: ${SECTOR_ACTIONS[firstCategory.sector]}`;
  }

  return null;
}

function buildContext(geo: GeoFilter): string {
  const rows = filterRequests(geo);
  return JSON.stringify(
    {
      scope: resolveGeo(geo).name,
      dataset: datasetMeta(),
      totals: kpis(rows),
      category_mix: categories(rows).map((category) => ({
        category: category.category,
        count: category.count,
        share: category.share,
        critical: category.critical,
        avg_priority_score: category.avg_score,
      })),
      top_hotspots: hotspots(rows, 6).map((hotspot) => ({
        district: hotspot.district,
        state: hotspot.state,
        category: hotspot.category,
        hotspot_score: hotspot.hotspot_score,
        count: hotspot.count,
        radius_km: hotspot.radius_km,
      })),
      top_priorities: priorityProjects(rows, 6).map((project) => ({
        project: project.project,
        district: project.district,
        state: project.state,
        priority_score: project.priority_score,
        complaint_volume: project.complaint_volume,
        gap_index: project.gap_index,
        affected_population: project.affected_population,
        recommended_action: project.recommended_action,
      })),
    },
    null,
    2
  );
}

export async function answerAssistantQuestion(input: {
  message: string;
  history: AssistantTurn[];
  geo: GeoFilter;
  generate?: (input: AssistantGenerationInput) => Promise<AssistantGenerationResult>;
}): Promise<AssistantAnswer> {
  const started = Date.now();
  const scope = resolveGeo(input.geo).name;
  const direct = answerFromData(input.message, input.geo);
  if (direct) {
    return {
      reply: direct,
      provider: 'rules-based',
      model: 'urbanmind-intent-engine',
      scope,
      note: null,
      latency_ms: Date.now() - started,
    };
  }

  if (!input.generate) {
    return {
      reply: 'I can answer questions about request totals, sector mix, hotspots, priority projects, language coverage, and the scoring methodology. Free-form answers are unavailable because Gemini is not configured.',
      provider: 'rules-based',
      model: 'deterministic-rules',
      scope,
      note: 'Google AI is not configured. This answer is rules based.',
      latency_ms: Date.now() - started,
    };
  }

  try {
    const result = await input.generate({
      message: input.message,
      history: input.history,
      context: buildContext(input.geo),
    });
    if (!result.text.trim()) throw new Error('Gemini returned an empty response.');
    return {
      reply: result.text.trim(),
      provider: 'google',
      model: result.model,
      scope,
      note: null,
      latency_ms: Date.now() - started,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 160) : 'unknown error';
    return {
      reply: 'I could not generate a grounded answer right now. Try a question about request totals, priority projects, hotspots, sector mix, language coverage, or the scoring methodology.',
      provider: 'rules-based',
      model: 'deterministic-rules',
      scope,
      note: `Gemini unavailable (${reason}). Showing rules-based capabilities.`,
      latency_ms: Date.now() - started,
    };
  }
}
