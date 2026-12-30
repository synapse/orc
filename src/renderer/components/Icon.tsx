import {
  Sun, Moon, Monitor, Activity, ArrowDown, ArrowDownToLine, ArrowLeft, ArrowRight, Blocks, BookOpen, Bot, Braces, Brain, Bug, Check,
  ChevronDown, ChevronUp, ChevronRight, CircleAlert, CircleCheck, CircleDashed, Clock3, Compass, Copy, Feather, FileSearch,
  FileText, Flag, FlaskConical, Folder, FolderOpen, Gauge, GitBranch, GripVertical, Hammer, Info,
  Layers, LayoutGrid, Lighthouse, Lightbulb, ListChecks, ListFilter, LockKeyhole, Maximize2, MessagesSquare,
  MoreHorizontal, Package, Palette, PanelBottom, PanelLeftClose, PanelLeftOpen, PanelsTopLeft, Play, Plus,
  RefreshCw, Rocket, Route, Ruler, Save, ScanEye, Search, Settings, Shield, ShieldCheck, Smartphone, Sparkles, Square,
  Terminal, Trash2, Upload, Workflow, Wrench, X, Globe, Grid3x3, FileCode, Split, Merge, Repeat, UserCheck, GitFork, Trophy, Bell, History, Type,
  Clock, Calendar, Mail, Link, Download, Eye, EyeOff, Star, Zap, Cpu, Database, Server, Code, Target, Filter, Shuffle, Scale, Puzzle, LocateFixed,
  Camera, Megaphone, ChartBar, CircleHelp, EllipsisVertical, WandSparkles, Undo2, Redo2, type LucideIcon,
} from 'lucide-react';

const icons: Record<string, LucideIcon> = {
  sun: Sun, moon: Moon, monitor: Monitor, activity: Activity, 'arrow-down': ArrowDown, 'arrow-down-to-line': ArrowDownToLine, 'arrow-left': ArrowLeft, 'arrow-right': ArrowRight,
  blocks: Blocks, 'book-open': BookOpen, bot: Bot, braces: Braces, brain: Brain, bug: Bug, check: Check,
  'chevron-down': ChevronDown, 'chevron-up': ChevronUp, 'chevron-right': ChevronRight, 'circle-alert': CircleAlert, 'circle-check': CircleCheck,
  'circle-dashed': CircleDashed, 'clock-3': Clock3, compass: Compass, copy: Copy, 'file-search': FileSearch,
  'file-text': FileText, flag: Flag, 'flask-conical': FlaskConical, folder: Folder, 'folder-open': FolderOpen,
  gauge: Gauge, 'git-branch': GitBranch, 'grip-vertical': GripVertical, hammer: Hammer, info: Info,
  layers: Layers, 'layout-grid': LayoutGrid, lightbulb: Lightbulb, 'list-checks': ListChecks, 'list-filter': ListFilter,
  'lock-keyhole': LockKeyhole, 'maximize-2': Maximize2, 'messages-square': MessagesSquare,
  'more-horizontal': MoreHorizontal, package: Package, 'palette': Palette, 'panel-bottom': PanelBottom,
  'panel-left-close': PanelLeftClose, 'panel-left-open': PanelLeftOpen, 'panels-top-left': PanelsTopLeft,
  play: Play, plus: Plus, 'refresh-cw': RefreshCw, rocket: Rocket, route: Route, ruler: Ruler, save: Save,
  'scan-eye': ScanEye, search: Search, settings: Settings, 'shield-check': ShieldCheck, smartphone: Smartphone, sparkles: Sparkles,
  square: Square, terminal: Terminal, 'trash-2': Trash2, upload: Upload, workflow: Workflow, wrench: Wrench, x: X, globe: Globe,
  'file-code': FileCode, split: Split, merge: Merge, repeat: Repeat, 'user-check': UserCheck, 'git-fork': GitFork, trophy: Trophy, bell: Bell, history: History, type: Type,
  clock: Clock, calendar: Calendar, mail: Mail, link: Link, download: Download, eye: Eye, 'eye-off': EyeOff, star: Star, zap: Zap, cpu: Cpu,
  database: Database, server: Server, code: Code, target: Target, filter: Filter, shuffle: Shuffle, scale: Scale, puzzle: Puzzle, 'locate-fixed': LocateFixed,
  camera: Camera, megaphone: Megaphone, 'chart-bar': ChartBar, 'circle-help': CircleHelp, 'more-vertical': EllipsisVertical, 'wand-sparkles': WandSparkles,
  'undo-2': Undo2, 'redo-2': Redo2,
  feather: Feather, grid: Grid3x3, lighthouse: Lighthouse, shield: Shield,
};
const legacy: Record<string, string> = { '▶️': 'play', '▶': 'play', '🏁': 'flag', '■': 'flag', '🧭': 'compass', '🛠️': 'hammer', '⚖️': 'scan-eye', '⚖': 'scan-eye', '🔧': 'wrench', '❓': 'messages-square', '🧪': 'flask-conical', '🤖': 'bot', '✦': 'bot', '›_': 'terminal' };
export function Icon({ name, size = 18, className = '' }: { name: string; size?: number; className?: string }) {
  const Svg = icons[legacy[name] ?? name] ?? Bot;
  return <Svg size={size} strokeWidth={1.7} aria-hidden="true" className={`icon ${className}`} />;
}
