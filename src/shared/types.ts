export interface Team { id: number; name: string; logo?: string }
export interface EventInfo { id: number; name: string; logo?: string; start?: number; end?: number; status: 'ongoing' | 'past'; location?: string }
export interface MatchMap { name: string; score1?: number; score2?: number; played: boolean }
export interface DemoSource { name: string; url: string }
export interface Match {
  id: number; url: string; date: number; team1: Team; team2: Team;
  score1: number; score2: number; format: string; stars: number;
  event: { id?: number; name: string }; followedTeamIds: number[];
  demoStatus: 'unknown' | 'available' | 'unavailable'; maps?: MatchMap[]; demos?: DemoSource[]; detailAt?: number;
}
export interface DownloadSegment { start: number; end: number; done: number }
export interface DownloadTask {
  id: string; matchId: number; matchLabel: string; source: DemoSource; directory: string;
  state: 'queued' | 'downloading' | 'paused' | 'extracting' | 'completed' | 'failed' | 'cancelled';
  bytes: number; total: number; speed: number; filename?: string; etag?: string; modified?: string;
  segments?: DownloadSegment[];
  error?: string; createdAt: number; files: DemoFile[];
}
export interface DemoFile { id: string; taskId: string; matchId: number; name: string; path: string; map?: string; bytes: number; missing?: boolean; inProject?: boolean; kept?: boolean; createdAt?: number; favorite?: boolean }
export type BrowserKind = 'chrome' | 'edge'
export type BrowserMode = 'native' | BrowserKind
export type BrowserPaths = Partial<Record<BrowserKind, string>>
export type HistoryKind = 'team' | 'event'
export interface HistoryPage { matches: Match[]; hasMore: boolean }
export interface Settings { autoRefresh?: boolean; browserMode?: BrowserMode; browserPaths?: BrowserPaths; libraryDir: string; steamPath: string; gamePath: string; browserPath: string; followedTeams: Team[]; retentionDays?: number; tutorialSeenVersion?: string }
export interface RefreshInfo { at?: number; complete: boolean; error?: string; count?: number }
export interface UpdateState {
  status: 'idle' | 'disabled' | 'checking' | 'available' | 'latest' | 'downloading' | 'downloaded' | 'error';
  version?: string; percent?: number; transferred?: number; total?: number; message?: string; checkedAt?: number;
}
export interface AppState {
  browsers: BrowserPaths; settings: Settings; recent: Match[]; events: EventInfo[]; downloads: DownloadTask[];
  refresh: RefreshInfo; busy: boolean; activity: string; verification: boolean; version: string; update: UpdateState;
  tutorial: boolean;
}
export interface EventPage { events: EventInfo[]; hasMore: boolean }
export interface EventMatches { event: EventInfo; matches: Match[]; refresh: RefreshInfo }
export type StudioPrompt = { id:string; message:string; detail:string }
export interface HubAPI {
  onPrompt:(listener:(prompt:StudioPrompt|null)=>void)=>()=>void
  replyPrompt:(id:string,ok:boolean)=>void
  studio(command:string,value?:unknown):Promise<any>; dropped(files:File[]):Promise<any>;
  state(): Promise<AppState>; refresh(): Promise<AppState>;
  setAutoRefresh(enabled:boolean): Promise<AppState>;
  dismissTutorial(): Promise<AppState>;
  setBrowser(kind: BrowserKind): Promise<AppState>;
  setBrowserMode(mode: BrowserMode): Promise<AppState>;
  cachedMatches(kind: HistoryKind, query: string): Promise<Match[]>;
  openResults(kind?: HistoryKind, id?: number): Promise<void>;
  cancelVerification():Promise<void>;
  historyMatches(kind: HistoryKind, id: number, page: number): Promise<HistoryPage>;
  historyTargets(kind: HistoryKind, query: string): Promise<Team[]>;
  searchTeams(query: string): Promise<Team[]>; follow(team: Team, enabled: boolean): Promise<AppState>;
  events(kind: 'ongoing' | 'past', offset?: number, year?: number, month?: number): Promise<EventPage>;
  searchEvents(query: string): Promise<EventInfo[]>; event(id: number, force?: boolean): Promise<EventMatches>;
  detail(id: number): Promise<Match>; eventForMatch(id: number): Promise<EventMatches>;
  download(matchId: number, sourceIndex: number): Promise<AppState>;
  task(id: string, action: 'pause' | 'resume' | 'cancel' | 'retry' | 'delete'): Promise<AppState>;
  chooseDirectory(): Promise<AppState>; choosePath(kind: 'steamPath' | 'gamePath' | 'browserPath'): Promise<AppState>;
  detect(): Promise<AppState>; play(fileId: string): Promise<{ command: string; started: boolean; message: string }>;
  openFile(fileId: string): Promise<void>; openHLTV(matchId: number): Promise<void>;
  showVerification(): Promise<void>; onState(callback: (state: AppState) => void): () => void;
  checkUpdate(): Promise<UpdateState>; downloadUpdate(): Promise<UpdateState>; installUpdate(): Promise<void>; openReleases(): Promise<void>;
  suggest(kind: 'teams' | 'events', query: string): Promise<Team[] | EventInfo[]>;
  deleteFiles(ids: string[]): Promise<AppState>;
  favoriteFile(id: string, favorite: boolean): Promise<AppState>;
  setRetention(days: number): Promise<AppState>;
}
