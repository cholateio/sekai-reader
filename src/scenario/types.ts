export interface RawMotion { MotionName?: string; FacialName?: string }
export interface RawTalk { WindowDisplayName?: string; Body?: string; Motions?: RawMotion[]; TalkCharacters?: { Character2dId?: number }[] }
/** AppearCharacters entries and LayoutData rows (snippet actions 2 and 4 index LayoutData). */
export interface RawCostume { Character2dId?: number; CostumeType?: string }
export interface RawEffect { EffectType: number; StringVal?: string }
export interface RawSnippet { Action: number; ReferenceIndex: number }
export interface RawScenario {
  m_Name?: string;
  ScenarioId?: string;
  FirstBackground?: string;
  Snippets: RawSnippet[];
  TalkData: RawTalk[];
  SpecialEffectData?: RawEffect[];
  AppearCharacters?: RawCostume[];
  LayoutData?: RawCostume[];
}

export interface Line {
  r: number;
  who: string;
  phone: boolean;
  group: boolean;
  body: string;
  face: string;
  motion: string;
  bg: string | null;
  flash: boolean;
  shake: boolean;
  /** Spine chibi of the single speaker in the costume worn at this line (data/chibi-index.json); absent when none. */
  chibi?: string;
  /** Japanese episodes only: offsets into `body` where a phrase starts (scripts/episode_json.ts); the bubble text
   *  wraps only there. */
  br?: number[];
}

export interface Scene {
  text: string;
  /** Evening or night, worded in the script's language (parse.ts WORDS). */
  time: string | null;
  bg: string | null;
  sekai: boolean;
  /** Number of lines that precede this caption in reading order. */
  before: number;
}

export interface Episode {
  sid: string; firstBg: string | null; lines: Line[]; scenes: Scene[];
  /** Set once the same episode exists in the other language (spec 2026-12-26): that script's speaker labels ->
   *  this one's, for the `cast` of the storyboard both share. Null when the labels do not map one to one. */
  names?: Record<string, string> | null;
}
