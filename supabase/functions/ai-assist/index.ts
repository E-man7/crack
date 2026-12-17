// AI for teachers and school leaders. The OpenRouter key stays here, never in the app.
//
// POST { task, input, messages? }  (signed-in staff only; each call is counted by ai_take())
//   task: chat | lesson_plan | scheme_of_work | questions | marking | warnings_summary | brief_summary
//
// Secrets (Edge Functions → Secrets):
//   OPENROUTER_API_KEY  required
//   AI_MODEL            optional, default openai/gpt-4o-mini
//   AI_DAILY_LIMIT      optional, calls per person per day (default 80)

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { CORS, json, userClientFor } from '../_shared/daraja.ts'

const TASKS = ['chat', 'lesson_plan', 'scheme_of_work', 'questions', 'marking', 'warnings_summary', 'brief_summary'] as const
type Task = typeof TASKS[number]

const KENYA = `You support teachers in Kenyan schools. Follow the Kenya Institute of Curriculum Development (KICD) curriculum designs:
the Competency Based Curriculum (CBC/CBE) for Pre-Primary, Grades 1-9 (Junior School) and Senior School, and the 8-4-4 syllabus for
Form 3 and Form 4 where those classes still run. Use Kenyan English, KES for money, and Kenyan contexts, names and examples.
Never invent official KICD codes or page numbers; if unsure of the exact strand or sub-strand wording, say the teacher should confirm it
against the KICD curriculum design. Be practical and concise. Use plain text with simple headings and numbered lists (no tables wider
than 4 columns, no HTML).`

function isCbc(level: string) {
  return !/form\s*[34]\b/i.test(level || '')
}

const s = (v: unknown, max = 600) => String(v ?? '').trim().slice(0, max)

function build(task: Task, input: Record<string, unknown>, ctx: { school?: string; teacher?: string }) {
  const level = s(input.level, 60)
  const subject = s(input.subject, 80)
  const topic = s(input.topic, 300)
  const extra = s(input.notes, 1200)
  const who = `School: ${ctx.school || 'a Kenyan school'}. Teacher: ${ctx.teacher || 'the teacher'}.`
  switch (task) {
    case 'lesson_plan': {
      const mins = Number(input.minutes) || (/grade\s*[1-3]\b|pp/i.test(level) ? 30 : /grade/i.test(level) ? 40 : 40)
      return {
        max: 1800,
        prompt: isCbc(level)
          ? `${who}\nWrite a CBC lesson plan.\nGrade: ${level}\nLearning area: ${subject}\nStrand / sub-strand or topic: ${topic}\nLesson length: ${mins} minutes\nLearners: ${s(input.learners, 20) || 'about 40'}\n${extra ? 'Teacher notes: ' + extra + '\n' : ''}
Use these headings: School, Grade, Learning area, Date, Time, Roll; Strand; Sub-strand; Specific learning outcomes (By the end of the lesson, the learner should be able to: a, b, c — knowledge, skill, attitude);
Key inquiry question(s); Learning resources (low-cost, locally available); Core competencies developed; Values; Pertinent and contemporary issues (PCIs);
Links to other learning areas; Organisation of learning (groups/pairs); Introduction (with minutes); Lesson development in steps (Step 1, 2, 3 with minutes and learner activities);
Conclusion (with minutes); Assessment (method and 3 sample questions or a checklist/rubric); Extended activity (home/community, parental involvement); Reflection on the lesson (blank lines for the teacher).`
          : `${who}\nWrite an 8-4-4 lesson plan.\nClass: ${level}\nSubject: ${subject}\nTopic / sub-topic: ${topic}\nLesson length: ${mins} minutes\n${extra ? 'Teacher notes: ' + extra + '\n' : ''}
Use these headings: School, Class, Subject, Date, Time, Roll; Topic; Sub-topic; Objectives (By the end of the lesson, the learner should be able to…);
Teaching/learning resources; References (course book, KLB/Longhorn etc. — generic, no page numbers); Lesson development table as steps:
Introduction, Step 1…n, Conclusion — each with time, teacher activity, learner activity; Evaluation questions; Assignment; Self-evaluation (blank).`,
      }
    }
    case 'scheme_of_work': {
      const weeks = Math.min(Math.max(Number(input.weeks) || 10, 1), 14)
      const per = Math.min(Math.max(Number(input.lessons_per_week) || 5, 1), 10)
      return {
        max: 3500,
        prompt: `${who}\nWrite a scheme of work.\n${isCbc(level) ? 'Grade' : 'Class'}: ${level}\n${isCbc(level) ? 'Learning area' : 'Subject'}: ${subject}\nTerm: ${s(input.term, 20) || 'this term'}\nTopics / strands to cover: ${topic || 'the usual ones for this term'}\nWeeks: ${weeks}\nLessons per week: ${per}\n${extra ? 'Teacher notes: ' + extra + '\n' : ''}
Lay it out week by week and lesson by lesson (Week 1 Lesson 1 …). For each lesson give: ${isCbc(level)
          ? 'Strand; Sub-strand; Specific learning outcomes; Key inquiry question; Learning experiences; Learning resources; Assessment methods; Reflection (blank)'
          : 'Topic; Sub-topic; Objectives; Teaching/learning activities; Resources; References; Remarks (blank)'}.
Keep each lesson to 3-5 short lines. Leave the last week for revision and assessment.`,
      }
    }
    case 'questions': {
      const n = Math.min(Math.max(Number(input.count) || 10, 1), 40)
      const kind = s(input.kind, 40) || 'mixed'
      return {
        max: 3000,
        prompt: `${who}\nSet ${n} assessment questions.\n${isCbc(level) ? 'Grade' : 'Class'}: ${level}\nSubject: ${subject}\nTopic(s): ${topic}\nQuestion type: ${kind} (multiple choice, short answer, structured, or competency-based tasks as asked)\nDifficulty: ${s(input.difficulty, 20) || 'mixed (easy, average, challenging)'}\n${extra ? 'Teacher notes: ' + extra + '\n' : ''}
Number the questions and show marks for each in brackets, e.g. (2 marks). Mix knowledge, understanding, application and higher-order questions.
${isCbc(level) ? 'Where suitable, make items competency-based with a real-life Kenyan scenario, and include a short rubric (exceeds / meets / approaches / below expectations).' : 'Follow KNEC style.'}
After the questions, give a MARKING SCHEME with the expected answers and how marks are awarded.`,
      }
    }
    case 'marking': {
      const max = Number(input.max_marks) || 10
      return {
        max: 1200,
        json: true,
        prompt: `${who}\nHelp mark one learner's answer. You suggest; the teacher decides.\n${isCbc(level) ? 'Grade' : 'Class'}: ${level || 'not given'}\nSubject: ${subject || 'not given'}\nQuestion: ${s(input.question, 1500)}\nMaximum marks: ${max}\nMarking scheme / expected answer: ${s(input.scheme, 2500) || '(none given: use sound subject knowledge)'}\nLearner's answer: ${s(input.answer, 4000)}
Reply with JSON only, no other text: {"score": number between 0 and ${max}, "out_of": ${max}, "level": "EE|ME|AE|BE" (CBC performance level for this score), "points_awarded": ["…"], "points_missed": ["…"], "feedback": "2-3 sentences to the learner, encouraging and specific", "confidence": "high|medium|low"}`,
      }
    }
    case 'warnings_summary':
      return {
        max: 900,
        prompt: `${who}\nYou are briefing the school leadership. Below is the early-warning data (JSON): students whose attendance or marks are dropping,
and class comparisons. Write a short brief: 1) the headline in two sentences; 2) the 5 most urgent students and why (name, class, the numbers);
3) classes that are slipping compared with before and with the school, and possible reasons to check; 4) five concrete actions for this week
(who should do what: class teacher calls, guidance and counselling, subject teacher remedial, parent meeting, fee follow-up if balances are high).
Do not invent facts that are not in the data.\nDATA:\n${s(JSON.stringify(input.data ?? {}), 14000)}`,
      }
    case 'brief_summary':
      return {
        max: 500,
        prompt: `${who}\nSummarise today's school brief for the Director in 4-6 short bullet points: money in (compare with yesterday and the week),
attendance, transport, boarding, and anything that needs action. Plain words, numbers in KES. Do not invent facts.\nDATA:\n${s(JSON.stringify(input.data ?? {}), 6000)}`,
      }
    default:
      return { max: 1000, prompt: '' }
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' })
  const auth = req.headers.get('Authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return json(401, { error: 'Sign in first' })

  const key = Deno.env.get('OPENROUTER_API_KEY')
  if (!key) return json(503, { error: 'AI is not set up yet. Ask the administrator to add OPENROUTER_API_KEY.' })

  let body: any
  try { body = await req.json() } catch { return json(400, { error: 'Send JSON' }) }
  const task = String(body?.task || 'chat') as Task
  if (!TASKS.includes(task)) return json(400, { error: 'Unknown task' })
  const input = (body?.input && typeof body.input === 'object') ? body.input : {}

  const user = userClientFor(auth)
  const { data: ctx, error: limitErr } = await user.rpc('ai_take', {
    p_task: task, p_limit: Number(Deno.env.get('AI_DAILY_LIMIT')) || 80,
  })
  if (limitErr) return json(limitErr.code === '42501' ? 403 : 429, { error: limitErr.message })

  // The warnings summary reads the data itself, with the caller's permissions.
  if (task === 'warnings_summary' && !input.data) {
    const { data, error } = await user.rpc('early_warnings', { p_window: Number(input.window) || 14, p_class: input.class ?? null })
    if (error) return json(403, { error: error.message })
    const d: any = data || {}
    input.data = { ...d, students: (d.students || []).slice(0, 60) }
  }
  if (task === 'brief_summary' && !input.data) {
    const { data, error } = await user.rpc('director_brief', { p_day: input.day ?? null })
    if (error) return json(403, { error: error.message })
    const { past: _p, ...rest } = (data || {}) as any
    input.data = rest
  }

  let messages: { role: string; content: string }[]
  let maxTokens = 1000
  let wantJson = false
  if (task === 'chat') {
    const history = Array.isArray(body?.messages) ? body.messages.slice(-12) : []
    messages = [
      { role: 'system', content: `${KENYA}\n${s(body?.context, 1500)}` },
      ...history
        .filter((m: any) => m && (m.role === 'user' || m.role === 'assistant'))
        .map((m: any) => ({ role: m.role, content: s(m.content, 4000) })),
    ]
    if (messages.length < 2) return json(400, { error: 'Say something first' })
  } else {
    const b = build(task, input, { school: (ctx as any)?.school_name, teacher: (ctx as any)?.teacher })
    if (task !== 'warnings_summary' && task !== 'brief_summary' && !s(input.topic) && !s(input.answer)) {
      return json(400, { error: task === 'marking' ? 'Paste the learner’s answer' : 'Enter the topic' })
    }
    maxTokens = b.max
    wantJson = !!b.json
    messages = [{ role: 'system', content: KENYA }, { role: 'user', content: b.prompt }]
  }

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://school-app.local',
      'X-Title': 'School AI assistant',
    },
    body: JSON.stringify({
      model: Deno.env.get('AI_MODEL') || 'openai/gpt-4o-mini',
      messages,
      max_tokens: maxTokens,
      temperature: task === 'marking' ? 0.2 : 0.6,
      ...(wantJson ? { response_format: { type: 'json_object' } } : {}),
    }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const msg = data?.error?.message || `AI service error (${res.status})`
    return json(502, { error: res.status === 402 ? 'The AI account has run out of credit.' : msg })
  }
  const text: string = data?.choices?.[0]?.message?.content?.trim() || ''
  if (!text) return json(502, { error: 'The AI gave no answer. Try again.' })

  let result: unknown = null
  if (wantJson) {
    try { result = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '')) } catch { result = null }
  }
  return json(200, { text, result, model: data?.model, usage: data?.usage })
})
