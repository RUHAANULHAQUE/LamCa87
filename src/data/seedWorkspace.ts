import type { SketchStroke, WorkspaceData } from '../types/lamca';

/**
 * A blank start for new learners: one empty map, ready for their first Skill.
 */
export function createBlankWorkspace(): WorkspaceData {
  const nowIso = new Date().toISOString();
  return {
    schemaVersion: 5,
    tabs: [
      {
        id: 'tab-main',
        name: 'My Study Map',
        createdAt: nowIso,
      },
    ],
    activeTabId: 'tab-main',
    skills: [],
    subjects: [],
    resources: [],
    learnFirstLinks: [],
  };
}

function daysAgoIso(daysAgo: number, hour = 15, minute = 20): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

const SAMPLE_CHECK_MARK: SketchStroke[] = [
  {
    id: 'mk-check-1',
    tool: 'pen',
    color: 'sage',
    width: 3.5,
    points: [
      { x: 0.2, y: 0.56 },
      { x: 0.38, y: 0.76 },
      { x: 0.56, y: 0.48 },
      { x: 0.82, y: 0.22 },
    ],
  },
];

const SAMPLE_STAR_MARK: SketchStroke[] = [
  {
    id: 'mk-star-1',
    tool: 'pen',
    color: 'amber',
    width: 3.2,
    points: [
      { x: 0.5, y: 0.14 },
      { x: 0.62, y: 0.78 },
      { x: 0.2, y: 0.38 },
      { x: 0.82, y: 0.38 },
      { x: 0.34, y: 0.78 },
      { x: 0.5, y: 0.14 },
    ],
  },
];

const SAMPLE_RING_MARK: SketchStroke[] = [
  {
    id: 'mk-ring-1',
    tool: 'pen',
    color: 'blue',
    width: 3.2,
    points: [
      { x: 0.54, y: 0.18 },
      { x: 0.78, y: 0.32 },
      { x: 0.8, y: 0.64 },
      { x: 0.52, y: 0.82 },
      { x: 0.24, y: 0.66 },
      { x: 0.24, y: 0.32 },
      { x: 0.56, y: 0.18 },
    ],
  },
];

const SAMPLE_SLASH_MARK: SketchStroke[] = [
  {
    id: 'mk-slash-1',
    tool: 'highlighter',
    color: 'coral',
    width: 4,
    points: [
      { x: 0.18, y: 0.68 },
      { x: 0.48, y: 0.52 },
      { x: 0.84, y: 0.34 },
    ],
  },
  {
    id: 'mk-slash-2',
    tool: 'pen',
    color: 'ink',
    width: 3,
    points: [
      { x: 0.22, y: 0.56 },
      { x: 0.42, y: 0.74 },
      { x: 0.78, y: 0.26 },
    ],
  },
];

/**
 * A warm, realistic sample study map so students can explore the 3D doodle map,
 * PDF Search, and Draw-to-Mark Study Calendar in one click.
 */
export function createSampleWorkspace(): WorkspaceData {
  const tabId = 'tab-sample';

  return {
    schemaVersion: 5,
    tabs: [
      {
        id: tabId,
        name: 'Exam Prep Sketchbook',
        createdAt: daysAgoIso(12, 9, 0),
      },
    ],
    activeTabId: tabId,
    skills: [
      { id: 'sk-bio', tabId, name: 'Cell Biology', createdAt: daysAgoIso(12, 9, 5) },
      { id: 'sk-calc', tabId, name: 'Calculus II', createdAt: daysAgoIso(11, 10, 0) },
    ],
    subjects: [
      { id: 'sub-energy', tabId, skillId: 'sk-bio', name: 'Cellular Energy', createdAt: daysAgoIso(12, 9, 10) },
      { id: 'sub-series', tabId, skillId: 'sk-calc', name: 'Infinite Series', createdAt: daysAgoIso(11, 10, 10) },
    ],
    resources: [
      {
        id: 'res-atp',
        tabId,
        skillId: 'sk-bio',
        subjectId: 'sub-energy',
        name: 'ATP & Glycolysis Notes',
        status: 'completed',
        timeSpentMinutes: 85,
        timeLogs: [
          {
            id: 'tlog-s1',
            timestamp: daysAgoIso(5, 16, 15),
            durationMinutes: 45,
            source: 'drawn',
            sketchMark: SAMPLE_CHECK_MARK,
            note: 'Sketched the 10-step glycolysis cycle from memory',
            docContext: {
              docTitle: 'Khan Academy — Glycolysis Overview',
              externalUrl: 'https://www.khanacademy.org/science/biology/cellular-respiration-and-fermentation/glycolysis/a/glycolysis',
            },
          },
          {
            id: 'tlog-s2',
            timestamp: daysAgoIso(2, 18, 30),
            durationMinutes: 40,
            source: 'drawn',
            sketchMark: SAMPLE_RING_MARK,
            note: 'Reviewed energy investment vs payoff phase',
            docContext: {
              docTitle: 'Khan Academy — Glycolysis Overview',
              externalUrl: 'https://www.khanacademy.org/science/biology/cellular-respiration-and-fermentation/glycolysis/a/glycolysis',
            },
          },
        ],
        links: [
          {
            id: 'lnk-glyco',
            title: 'Khan Academy — Glycolysis Overview',
            url: 'https://www.khanacademy.org/science/biology/cellular-respiration-and-fermentation/glycolysis/a/glycolysis',
            kind: 'article',
          },
        ],
        referenceNotes:
          'Glycolysis happens in the cytosol (no oxygen needed).\nNet yield per glucose: 2 ATP + 2 NADH + 2 pyruvate.\nKey control enzyme: PFK-1.',
        lastStudiedAt: daysAgoIso(2, 18, 30),
        lastDocId: 'ext:res-atp:lnk-glyco',
        createdAt: daysAgoIso(12, 9, 15),
      },
      {
        id: 'res-krebs',
        tabId,
        skillId: 'sk-bio',
        subjectId: 'sub-energy',
        name: 'Citric Acid Cycle',
        status: 'in_progress',
        timeSpentMinutes: 60,
        timeLogs: [
          {
            id: 'tlog-s3',
            timestamp: daysAgoIso(0, 14, 10),
            durationMinutes: 60,
            source: 'drawn',
            sketchMark: SAMPLE_STAR_MARK,
            note: 'Traced carbons from Acetyl-CoA through oxaloacetate',
            docContext: {
              docTitle: 'OpenStax Biology — Citric Acid Cycle',
              externalUrl: 'https://openstax.org/books/biology-2e/pages/7-3-oxidation-of-pyruvate-and-the-citric-acid-cycle',
            },
          },
        ],
        links: [
          {
            id: 'lnk-krebs',
            title: 'OpenStax Biology — Citric Acid Cycle',
            url: 'https://openstax.org/books/biology-2e/pages/7-3-oxidation-of-pyruvate-and-the-citric-acid-cycle',
            kind: 'docs',
          },
        ],
        referenceNotes:
          'Occurs in the mitochondrial matrix.\nRemember the mnemonic: Citrate Is Krebs Starting Substrate For Making Oxaloacetate.',
        lastStudiedAt: daysAgoIso(0, 14, 10),
        lastDocId: 'ext:res-krebs:lnk-krebs',
        createdAt: daysAgoIso(12, 9, 20),
      },
      {
        id: 'res-membrane',
        tabId,
        skillId: 'sk-bio',
        subjectId: null,
        name: 'Cell Membrane Transport',
        status: 'in_progress',
        timeSpentMinutes: 15,
        timeLogs: [
          {
            id: 'tlog-s4',
            timestamp: daysAgoIso(4, 11, 0),
            durationMinutes: 15,
            source: 'manual',
            note: 'Quick skim of active vs passive diffusion',
          },
        ],
        links: [],
        referenceNotes: 'Passive transport moves down the gradient; active transport spends ATP.',
        lastStudiedAt: daysAgoIso(4, 11, 0),
        lastDocId: null,
        createdAt: daysAgoIso(10, 11, 0),
      },
      {
        id: 'res-conv',
        tabId,
        skillId: 'sk-calc',
        subjectId: 'sub-series',
        name: 'Convergence Tests Cheat Sheet',
        status: 'in_progress',
        timeSpentMinutes: 55,
        timeLogs: [
          {
            id: 'tlog-s5',
            timestamp: daysAgoIso(1, 19, 45),
            durationMinutes: 35,
            source: 'drawn',
            sketchMark: SAMPLE_SLASH_MARK,
            note: 'Ratio test vs comparison test practice',
            docContext: {
              docTitle: 'Paul’s Online Math Notes — Convergence Tests',
              externalUrl: 'https://tutorial.math.lamar.edu/Classes/CalcII/SeriesStrategy.aspx',
            },
          },
          {
            id: 'tlog-s6',
            timestamp: daysAgoIso(0, 10, 15),
            durationMinutes: 20,
            source: 'manual',
            note: 'Morning drill on alternating series',
            docContext: {
              docTitle: 'Paul’s Online Math Notes — Convergence Tests',
              externalUrl: 'https://tutorial.math.lamar.edu/Classes/CalcII/SeriesStrategy.aspx',
            },
          },
        ],
        links: [
          {
            id: 'lnk-paul',
            title: 'Paul’s Online Math Notes — Convergence Tests',
            url: 'https://tutorial.math.lamar.edu/Classes/CalcII/SeriesStrategy.aspx',
            kind: 'docs',
          },
        ],
        referenceNotes:
          'Always check divergence test first (lim a_n != 0 => diverges).\nFactorials or exponentials => Ratio Test.',
        lastStudiedAt: daysAgoIso(0, 10, 15),
        lastDocId: 'ext:res-conv:lnk-paul',
        createdAt: daysAgoIso(11, 10, 15),
      },
      {
        id: 'res-taylor',
        tabId,
        skillId: 'sk-calc',
        subjectId: 'sub-series',
        name: 'Taylor & Maclaurin Polynomials',
        status: 'not_started',
        timeSpentMinutes: 0,
        timeLogs: [],
        links: [
          {
            id: 'lnk-3b1b',
            title: '3Blue1Brown — Taylor Series',
            url: 'https://www.youtube.com/watch?v=3d6DsjIBzJ4',
            kind: 'video',
          },
        ],
        referenceNotes: 'Memorize expansions for e^x, sin(x), cos(x), and 1/(1-x).',
        lastStudiedAt: null,
        lastDocId: null,
        createdAt: daysAgoIso(11, 10, 25),
      },
    ],
    learnFirstLinks: [
      {
        id: 'lf-1',
        tabId,
        firstId: 'resource:res-atp',
        thenId: 'resource:res-krebs',
        createdAt: daysAgoIso(12, 9, 30),
      },
      {
        id: 'lf-2',
        tabId,
        firstId: 'resource:res-conv',
        thenId: 'resource:res-taylor',
        createdAt: daysAgoIso(11, 10, 30),
      },
    ],
  };
}
