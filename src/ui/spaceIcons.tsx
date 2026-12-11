import {
  Anchor, Apple, Archive, AtSign, Atom, Baby, Beer, Bell, Bike, Book, BookOpen, Bookmark, Bot, Brain, Briefcase, Brush, Bug,
  Building2, Calculator, Calendar, Camera, Car, Carrot, Cat, ChartColumn, ChartLine, Clock, Cloud, Code, Coffee, Compass, Cpu,
  Crown, Database, Dice5, Dog, DollarSign, Dumbbell, Feather, FileText, Film, Fish, Flag, FlaskConical, Flame, Flower2, Folder,
  Gamepad2, Gavel, Gem, Gift, Globe, GraduationCap, Hammer, Hash, Headphones, Heart, HeartPulse, Hotel, House, IceCreamCone,
  Image, Inbox, Infinity as InfinityIcon, Kanban, Key, Landmark, Layers, LayoutGrid, Leaf, Library, Lightbulb, ListTodo, Lock,
  Mail, Map as MapIcon, MessageCircle, Mic, Microscope, Moon, Mountain, Music, Newspaper, NotebookPen, Package, Palette, PawPrint,
  PenTool, Pill, Pizza, Plane, Podcast, Puzzle, Radio, Rocket, Scale, Scissors, Server, Shield, Ship, Shirt, ShoppingCart,
  Smile, Sparkles, Star, Stethoscope, Store, Sun, Tag, Target, Tent, Terminal, TrainFront, TreePine, Trophy, Truck, Tv, User,
  Users, Utensils, Video, Wallet, Wine, Wrench, Zap,
  type LucideIcon,
} from 'lucide-react';
import type { Space, SpaceIcon } from '../core/model';
import { cn } from './primitives';

/** 内置 SVG 图标库（lucide），按用途排列 */
export const LUCIDE_ICONS: Record<string, LucideIcon> = {
  Briefcase, Building2, Kanban, ListTodo, Calendar, Clock, Mail, MessageCircle, Users, User, Code, Terminal, Bug, Database,
  Server, Cloud, Cpu, Bot, Brain, Layers, LayoutGrid, FileText, Folder, Archive, Inbox, Bookmark, Tag, Hash, AtSign,
  ChartLine, ChartColumn, Calculator, Wallet, DollarSign, Scale, Gavel, Landmark, Store, ShoppingCart, Package, Truck,
  BookOpen, Book, Library, GraduationCap, NotebookPen, Microscope, FlaskConical, Atom, Lightbulb, Target, Trophy, Rocket,
  House, Heart, HeartPulse, Stethoscope, Pill, Baby, Dog, Cat, PawPrint, Fish, Coffee, Utensils, Pizza, Apple, Carrot,
  IceCreamCone, Wine, Beer, Shirt, Scissors, Gift, Music, Headphones, Mic, Radio, Podcast, Film, Video, Tv, Camera, Image,
  Palette, Brush, PenTool, Gamepad2, Puzzle, Dice5, Dumbbell, Bike, Plane, Car, TrainFront, Ship, Hotel, Tent, Compass,
  MapIcon, Mountain, TreePine, Leaf, Flower2, Sun, Moon, Zap, Flame, Star, Sparkles, Crown, Gem, Key, Lock, Shield, Bell,
  Flag, Anchor, Feather, InfinityIcon, Wrench, Hammer, Newspaper, Globe, Smile,
};

/** 精选 emoji，按类别 */
export const EMOJI_GROUPS: [string, string[]][] = [
  ['常用', ['🏠', '💼', '📚', '🎮', '🛒', '🎵', '🎬', '✈️', '💡', '⭐', '🔥', '❤️', '🚀', '🎯', '📌', '🗂️']],
  ['工作', ['💻', '🖥️', '⌨️', '🧑‍💻', '📊', '📈', '📉', '📋', '📝', '📎', '📁', '🗃️', '🗄️', '📅', '⏰', '📧', '📞', '🏢', '🤝', '💰', '💳', '🧾', '⚖️', '🔧', '🛠️', '⚙️', '🧪', '🔬', '🧠', '🤖', '🐛', '🔒']],
  ['学习', ['📖', '📕', '📗', '📘', '📙', '🎓', '✏️', '🖊️', '🖍️', '📐', '🧮', '🌐', '🗺️', '🧭', '🔭', '🧬']],
  ['生活', ['🍳', '🍜', '🍣', '🍕', '☕', '🍵', '🍺', '🍷', '🛍️', '👕', '👟', '💄', '🏥', '💊', '🏋️', '🧘', '🚴', '⚽', '🏀', '🎾', '🐶', '🐱', '👶', '🏡', '🛋️', '🧹', '🪴', '🚗', '🚆', '🏖️', '⛰️', '🏕️']],
  ['娱乐', ['🎧', '🎤', '🎸', '🎹', '🎨', '📷', '📺', '🎥', '🍿', '🎲', '🧩', '🕹️', '👾', '🃏', '🎭', '📻']],
  ['自然', ['🌱', '🌿', '🍀', '🌲', '🌸', '🌻', '🌙', '☀️', '⛅', '🌈', '❄️', '🌊', '🔆', '🍎', '🍊', '🍋']],
  ['符号', ['🔴', '🟠', '🟡', '🟢', '🔵', '🟣', '⚫', '⚪', '🟥', '🟧', '🟨', '🟩', '🟦', '🟪', '⬛', '⬜', '💎', '👑', '🏆', '🎁', '🔔', '🏷️', '♾️', '✅']],
];

export const SPACE_COLORS = ['#6366f1', '#3b82f6', '#06b6d4', '#10b981', '#84cc16', '#f59e0b', '#f97316', '#ef4444', '#ec4899', '#a855f7', '#64748b', '#78716c'];

export function iconOf(space: Pick<Space, 'icon' | 'emoji' | 'name'>): SpaceIcon {
  if (space.icon) return space.icon;
  return { kind: 'emoji', value: space.emoji || space.name.slice(0, 1) };
}

/** 渲染 Space 图标（emoji / SVG / 图片） */
export function SpaceIconView({ space, icon, size = 18, color, className }: { space?: Pick<Space, 'icon' | 'emoji' | 'name' | 'color'>; icon?: SpaceIcon; size?: number; color?: string; className?: string }) {
  const ic = icon ?? iconOf(space!);
  if (ic.kind === 'image') {
    return <img src={ic.value} alt="" draggable={false} className={cn('shrink-0 rounded object-cover', className)} style={{ width: size, height: size }} />;
  }
  if (ic.kind === 'lucide') {
    const C = LUCIDE_ICONS[ic.value] ?? Folder;
    return <C size={size} className={cn('shrink-0', className)} style={{ color: color ?? space?.color }} />;
  }
  return (
    <span className={cn('inline-flex shrink-0 items-center justify-center leading-none', className)} style={{ fontSize: size * 0.95, width: size, height: size }}>
      {ic.value}
    </span>
  );
}

/** 把用户上传的图片裁成正方形并缩到 64px，返回 PNG data URL */
export async function imageToIcon(file: File, px = 64): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new window.Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('无法读取这张图片'));
      i.src = url;
    });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = px;
    const g = canvas.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, px, px);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}
