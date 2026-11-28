import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Volume2, X } from 'lucide-react';
import { frequencyBadges, frequencyListName } from '../utils/frequencyBadge';
import { tokenizeText } from '../utils/japanese';
import { lookupWord, mensajeSinDefinicion } from '../utils/dictionary';
import { nombreCambioEn } from '../utils/desconjugar';
import { sitioEnVertical } from '../utils/posicionPopupVertical';
import { sitioEnHorizontal } from '../utils/posicionPopupHorizontal';

/** El ancho que la tarjeta del diccionario querría tener, y lo mínimo con que sigue siendo legible. */
const ANCHO_POPUP = 380;
const ANCHO_MINIMO_POPUP = 300;
import { db } from '../utils/db';
import { FSRS6, Rating, State, getPreviousSrsState } from '../utils/fsrs';
import html2canvas from 'html2canvas';
import { t } from '../utils/i18n';
import { synthesizeSpeechAzure } from '../utils/azureTtsService';
import { updateDiscordReading, clearDiscordPresence } from '../utils/discordRpc';
import { getPitchAccent, getPitchMorae } from '../utils/pitchAccent';
import { playWordAudio, type WordAudioPlayback } from '../utils/wordAudio';
import { syncJitenReview, syncJitenForget } from '../utils/jitenSync';
import { modoAnalizador } from '../utils/parserSettingsStore';

// Direct reader engine imports
import ReaderEngine, { chapterDisplayTitle, type ReaderEngineApi } from './reader/ReaderEngine';
import NativeReaderHost, { type NativeTextSelection } from './reader/NativeReaderHost';
import { NativeReader, bookParagraphChars, bookParagraphText, isNativeReaderAvailable } from '../utils/nativeReader';
import ReadAloudBar from './reader/ReadAloudBar';
import AudioSyncPlayer from './reader/AudioSyncPlayer';
import { AUDIOBOOK_LINK_EVENT, getAudiobookLink, isAudiobookshelfConfigured } from '../utils/audiobookshelfService';
import { buildFromSrt, prepareAlignment, saveAlignmentSrt, type LoadedAlignment } from '../utils/alignmentStore';
import { paragraphAtTime, timeOfParagraph } from '../utils/readAlongAlignment';
import { descargarAlineacion } from '../utils/alineacionRemota';
import { decidirSeguimiento } from '../utils/seguimientoAudio';
import { pintarFrase, rangoDeFrase } from '../utils/anclajeFrase';
import { capituloVecino } from '../utils/capitulos';
import ReadAloudSettings from './reader/ReadAloudSettings';
import ReaderPageBar from './reader/ReaderPageBar';
import InstalarTraduccion from './reader/InstalarTraduccion';
import BookSearchPanel from './reader/BookSearchPanel';
import HighlightNoteDialog from './reader/HighlightNoteDialog';
import {
  HIGHLIGHT_COLORS,
  exportHighlights,
  highlightCssName,
  newHighlightId,
  type BookHighlight,
  type HighlightColor,
} from '../utils/highlights';
import { blockText, offsetInBlock, rangeForOffsets, setNamedHighlight } from '../utils/readerText';
import { useReadAloud } from './reader/useReadAloud';
import { useReadAloudPlayer } from './reader/useReadAloudPlayer';
import ReaderNavbar from './reader/ReaderNavbar';
import ReaderSidebar from './reader/ReaderSidebar';
import { activeTocEntry, buildTocEntries } from '../utils/toc';
import ReaderSettingsPopover from './reader/ReaderSettingsPopover';
import { Capacitor } from '@capacitor/core';
import { isPhoneUI } from '../utils/platform';
import { useAutoReadingStats } from './reader/useAutoReadingStats';
import { componiendoConIME, esCampoDeTexto, escribiendoEnAlgo } from '../utils/escrituraIME';
import YoruParserSettings from './reader/YoruParserSettings';
import CharacterCounter from './reader/CharacterCounter';
import SelectionToolbar from './reader/SelectionToolbar';
import { useReaderSettings, ReaderSettingsState, baseReaderTheme } from '../hooks/useReaderSettings';
import { useResolvedTheme } from '../utils/theme';
import { useBackHandler } from '../hooks/useBackButton';

// Page-turn keys handled inside ReaderEngine.
const ENGINE_PAGE_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', ' ']);

interface PitchAccentGraphProps {
  reading: string;
  position: number;
  // Small line without mora labels, next to the reading in the popup.
  compact?: boolean;
}

// Beautiful Interactive SVG Pitch Accent Graph
function PitchAccentGraph({ reading, position, compact = false }: PitchAccentGraphProps) {
  const morae = getPitchMorae(reading);
  if (morae.length === 0) return null;

  const nodeSpacing = compact ? 13 : 30;
  const height = compact ? 20 : 50;
  const padding = compact ? 5 : 12;
  const highY = compact ? 5 : 12;
  const lowY = compact ? 15 : 28;
  const width = morae.length * nodeSpacing + padding * 2;

  const getLevel = (idx: number) => {
    const moraNum = idx + 1; // 1-based index
    if (position === 0) {
      return moraNum === 1 ? 0 : 1; // Low, then High...
    } else if (position === 1) {
      return moraNum === 1 ? 1 : 0; // High, then Low...
    } else {
      if (moraNum === 1) return 0;
      if (moraNum <= position) return 1;
      return 0;
    }
  };

  const points = morae.map((mora, idx) => {
    const x = padding + idx * nodeSpacing;
    const level = getLevel(idx);
    const y = level === 1 ? highY : lowY;
    return { x, y, mora, idx, level };
  });

  let dropLine: { x1: number; y1: number; x2: number; y2: number } | null = null;
  if (position > 0 && position <= morae.length) {
    const lastHighPoint = points[position - 1];
    const nextX = lastHighPoint.x + nodeSpacing / 2;
    const dropY = lowY;
    dropLine = { x1: lastHighPoint.x, y1: lastHighPoint.y, x2: nextX, y2: dropY };
  }

  if (compact) {
    return (
      <svg width={width} height={height} style={{ overflow: 'visible', flexShrink: 0 }} aria-label={`${reading} [${position}]`}>
        {points.slice(1).map((pt, idx) => (
          <line key={`line-${idx}`} x1={points[idx].x} y1={points[idx].y} x2={pt.x} y2={pt.y} stroke="#38bdf8" strokeWidth="1.5" />
        ))}
        {dropLine && <line x1={dropLine.x1} y1={dropLine.y1} x2={dropLine.x2} y2={dropLine.y2} stroke="#ef4444" strokeWidth="1.5" strokeDasharray="2 2" />}
        {points.map(pt => (
          <circle key={`node-${pt.idx}`} cx={pt.x} cy={pt.y} r="2.5" fill={pt.level === 1 ? '#38bdf8' : '#1e293b'} stroke="#38bdf8" strokeWidth="1.2" />
        ))}
      </svg>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '2px', margin: '8px 0' }}>
      <div style={{ overflowX: 'auto', maxWidth: '100%', background: 'rgba(255,255,255,0.01)', borderRadius: '6px', padding: '4px 8px', border: '1px solid rgba(255,255,255,0.03)' }}>
        <svg width={width} height={height} style={{ overflow: 'visible' }}>
          {points.map((pt, idx) => {
            if (idx === 0) return null;
            const prev = points[idx - 1];
            return (
              <line
                key={`line-${idx}`}
                x1={prev.x}
                y1={prev.y}
                x2={pt.x}
                y2={pt.y}
                stroke="#38bdf8"
                strokeWidth="2"
              />
            );
          })}

          {dropLine && (
            <>
              <line
                x1={dropLine.x1}
                y1={dropLine.y1}
                x2={dropLine.x2}
                y2={dropLine.y2}
                stroke="#ef4444"
                strokeWidth="2"
                strokeDasharray="2 2"
              />
              <circle
                cx={dropLine.x2}
                cy={dropLine.y2}
                r="3"
                fill="none"
                stroke="#ef4444"
                strokeWidth="1.5"
              />
            </>
          )}

          {points.map((pt) => (
            <g key={`node-${pt.idx}`}>
              <circle
                cx={pt.x}
                cy={pt.y}
                r="3.5"
                fill={pt.level === 1 ? '#38bdf8' : '#1e293b'}
                stroke="#38bdf8"
                strokeWidth="1.5"
              />
              <text
                x={pt.x}
                y={height - 4} // Always align text at the bottom
                textAnchor="middle"
                fill="#ffffff"
                style={{ fontSize: '0.64rem', fontFamily: 'var(--font-japanese)', fontWeight: 600 }}
              >
                {pt.mora}
              </text>
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}

// Hash a string ID to a positive 32-bit integer for ttu-reader compatibility
function hashStringToInt(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

// Extract the sentence containing the selected text inside the iframe DOM
function getSentenceFromSelection(selection: Selection): string {
  const node = selection.anchorNode;
  if (!node) return '';
  
  let container: Node | null = node;
  while (container && container.nodeType !== Node.ELEMENT_NODE) {
    container = container.parentNode;
  }
  if (!container) return '';
  
  const text = container.textContent || '';
  const selectedText = selection.toString();
  
  const sentences = text.split(/(?<=[。！？\n])/g);
  const match = sentences.find(s => s.includes(selectedText));
  return match ? match.trim() : selectedText;
}

function getSentenceFromElement(element: HTMLElement): string {
  let container: Node | null = element;
  while (container && container.nodeType !== Node.ELEMENT_NODE) {
    container = container.parentNode;
  }
  if (!container) return '';
  const text = container.textContent || '';
  const wordText = element.textContent || '';
  const sentences = text.split(/(?<=[。！？\n])/g);
  const match = sentences.find(s => s.includes(wordText));
  return match ? match.trim() : wordText;
}

function sanitizeDictionaryHtml(html: string): string {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const allowedTags = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'BR', 'SPAN', 'RUBY', 'RT', 'RP', 'SMALL', 'SUB', 'SUP', 'UL', 'OL', 'LI', 'DIV', 'P']);
  const cleanNode = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return (node.textContent || '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const element = node as Element;
    const children = Array.from(element.childNodes).map(cleanNode).join('');
    if (!allowedTags.has(element.tagName)) return children;
    const tag = element.tagName.toLowerCase();
    return tag === 'br' ? '<br>' : `<${tag}>${children}</${tag}>`;
  };
  return Array.from(parsed.body.childNodes).map(cleanNode).join('');
}

export function getUniqueFrequencies(frequencies: any[]): any[] {
  if (!frequencies || frequencies.length === 0) return [];
  
  const bestFreqs: Record<string, any> = {};
  frequencies.forEach(f => {
    const dict = f.dictionary;
    let numVal = Infinity;
    if (typeof f.value === 'number') {
      numVal = f.value;
    } else if (f.value) {
      const parsed = parseInt(String(f.value).replace(/[^\d]/g, ''), 10);
      if (!isNaN(parsed)) {
        numVal = parsed;
      }
    } else if (f.displayValue) {
      const parsed = parseInt(String(f.displayValue).replace(/[^\d]/g, ''), 10);
      if (!isNaN(parsed)) {
        numVal = parsed;
      }
    }
    
    if (!bestFreqs[dict]) {
      bestFreqs[dict] = { ...f, parsedValue: numVal };
    } else {
      if (numVal < bestFreqs[dict].parsedValue) {
        bestFreqs[dict] = { ...f, parsedValue: numVal };
      }
    }
  });
  
  const seenDicts = new Set<string>();
  const orderedResult: any[] = [];
  frequencies.forEach(f => {
    if (!seenDicts.has(f.dictionary)) {
      seenDicts.add(f.dictionary);
      if (bestFreqs[f.dictionary]) {
        orderedResult.push(bestFreqs[f.dictionary]);
      }
    }
  });
  
  return orderedResult;
}

interface ReaderProps {
  book: any;
  onBack: (targetTab?: string) => void;
  onUpdateProgress: (bookId: string, currentChapter: number, currentPage: number, percent: number) => void;
  onIncrementReadingStats: (bookId: string, chars: number, seconds: number) => void;
  onSaveReadingStats?: (title: string, chars: number, seconds: number, sessions?: number) => Promise<void>;
  /** Guardar en la biblioteca el libro temporal que se esta leyendo. */
  onKeepTemporary?: () => void;
  wordStatuses: Record<string, string>;
  onSetWordStatus: (word: string, status: string, wordData?: any) => void;
  settings: any;
  onSaveSettings: (settings: any) => void;
  onUpdateBookDetails?: (bookId: string, data: any) => Promise<void>;
}

/** Sitio que el contador del modo limpio le pide a la página por abajo, en px de CSS. */
const CONTADOR_PX = 18;

export default function Reader({ 
  book, 
  onBack, 
  onUpdateProgress, 
  onIncrementReadingStats,
  onSaveReadingStats,
  onKeepTemporary,
  wordStatuses, 
  onSetWordStatus, 
  settings, 
  onSaveSettings,
  onUpdateBookDetails
}: ReaderProps) {
  const lang = settings.appLanguage || 'en';
  const finalizeReadingSessionRef = useRef<() => void>(() => {});
  /*
    Lo leído se cuenta solo, desde que se abre el libro: es lo que llena Estadísticas.
    La «sesión de lectura» de más abajo sigue existiendo, pero ya solo es un cronómetro
    para medir la velocidad de un rato; no escribe en las estadísticas, o lo mismo se
    contaría dos veces.
  */
  const { onPosition: countReadingPosition, finalize: finalizeAutoStats } = useAutoReadingStats({
    bookId: book.id,
    title: book.title || '',
    onSave: onSaveReadingStats,
    onIncrement: onIncrementReadingStats,
  });

  const handleBack = useCallback(() => {
    flushProgressRef.current();
    finalizeReadingSessionRef.current();
    finalizeAutoStats();
    const updatedSettings = db.getSettings();
    db.saveSettings(updatedSettings);
    onSaveSettings(updatedSettings);
    onBack();
  }, [onSaveSettings, onBack, finalizeAutoStats]);

  const [readerSettings, rawSetReaderSetting] = useReaderSettings();
  /** El esquema de la app ya traducido: «Sistema» no es un tema que se pueda pintar. */
  const appTheme = useResolvedTheme(settings.theme);

  const fsrsSettings = db.getSettings();
  const fsrsRetentionRate = fsrsSettings.fsrsRetentionRate !== undefined ? Number(fsrsSettings.fsrsRetentionRate) : 0.90;
  const fsrsMaxInterval = fsrsSettings.fsrsMaxInterval !== undefined ? Number(fsrsSettings.fsrsMaxInterval) : 36500;
  const fsrsEnableFuzz = fsrsSettings.fsrsEnableFuzz !== undefined ? Boolean(fsrsSettings.fsrsEnableFuzz) : true;

  const fsrs = useMemo(() => {
    return new FSRS6({
      request_retention: fsrsRetentionRate,
      maximum_interval: fsrsMaxInterval,
      enable_fuzz: fsrsEnableFuzz,
    });
  }, [fsrsRetentionRate, fsrsMaxInterval, fsrsEnableFuzz]);
  const setReaderSetting = useCallback(<K extends keyof ReaderSettingsState>(key: K, value: ReaderSettingsState[K]) => {
    rawSetReaderSetting(key, value);
    // The app theme follows the book's base colours (contrast/twilight/console are variants).
    if (key === 'theme') {
      const base = baseReaderTheme(String(value));
      if (appTheme !== base) {
        onSaveSettings({ ...settings, theme: base });
      }
    }
  }, [rawSetReaderSetting, settings, onSaveSettings]);
  const [sidebarMode, setSidebarMode] = useState<'toc' | 'bookmarks' | 'notes' | 'session' | null>(null);
  const sidebarModeRef = useRef(sidebarMode);
  sidebarModeRef.current = sidebarMode;
  const [bookmarks, setBookmarks] = useState<any[]>(book.bookmarks || []);
  const [currentProgress, setCurrentProgress] = useState({
    currChars: book.progress?.currentPage || 0,
    totalChars: 0,
    lastIndex: book.progress?.currentPage || 0,
    currSection: book.progress?.currentChapter || 0,
  });

  // Discord Rich Presence Integration
  useEffect(() => {
    updateDiscordReading(book, settings, currentProgress);
    return () => {
      clearDiscordPresence();
    };
  }, [book, settings, currentProgress.currSection, currentProgress.currChars]);

  const [isGalleryOpen, setIsGalleryOpen] = useState(false);
  const [galleryIndex, setGalleryIndex] = useState(0);
  const [isJumpModalOpen, setIsJumpModalOpen] = useState(false);
  const [jumpPosition, setJumpPosition] = useState(1);
  const [targetCharPosition, setTargetCharPosition] = useState<number | null>(null);
  const [isExtSettingsOpen, setIsExtSettingsOpen] = useState(false);
  const [extId, setExtId] = useState<string | null>(null);
  const [deckSelectorWord, setDeckSelectorWord] = useState<string | null>(null);
  const [newDeckInput, setNewDeckInput] = useState('');

  // Extract all images from book chapters
  const bookImages = useMemo<string[]>(() => {
    if (!book || !book.chapters) return [];
    const urls: string[] = [];
    book.chapters.forEach(chapter => {
      const lines = (chapter.content || '').split(/\r?\n/);
      lines.forEach(line => {
        if (line.startsWith('{img:') && line.endsWith('}')) {
          const src = line.substring(5, line.length - 1);
          if (src) urls.push(src);
        } else {
          const regex = /\{img:([^{}]+)\}/gi;
          let match;
          while ((match = regex.exec(line)) !== null) {
            if (match[1]) urls.push(match[1]);
          }
        }
      });
    });
    return Array.from(new Set(urls));
  }, [book]);

  const [session, setSession] = useState({
    isActive: false,
    isPaused: false,
    readingTime: 0,
    charsRead: 0,
    speed: 0,
    initialChars: 0,
  });
  const readingTrackerRef = useRef({
    active: false,
    paused: false,
    lastPosition: currentProgress.currChars,
    furthestPosition: currentProgress.currChars,
    lastTickAt: 0,
    partialSecondMs: 0,
    pendingChars: 0,
    pendingSeconds: 0,
    totalChars: 0,
    totalSeconds: 0,
  });
  const skipNextReadingPositionRef = useRef(false);

  const [selection, setSelection] = useState<any | null>(null);
  /** A chapter (not a section) to open: what the table of contents asks for. */
  const [navTargetSection, setNavTargetSection] = useState<number | null>(null);
  // What the table of contents lists: the book's own index, not one row per file of the EPUB.
  const tocEntries = useMemo(() => buildTocEntries(book.chapters || [], book.title).map((entry, idx) => ({
    id: `toc-${idx}`,
    title: chapterDisplayTitle(entry.title, entry.chapterIndex, lang),
    level: entry.level,
    chapterIndex: entry.chapterIndex,
  })), [book.chapters, book.title, lang]);
  const [navTargetParagraphId, setNavTargetParagraphId] = useState<number | null>(null);

  const [selectedWord, setSelectedWord] = useState<any | null>(null);
  const [dictEntry, setDictEntry] = useState<any | null>(null);
  const [showAllSenses, setShowAllSenses] = useState(false);
  const [showAllFreqs, setShowAllFreqs] = useState(false);
  const popupSwipeRef = useRef<number | null>(null);
  const [dictLoading, setDictLoading] = useState(false);
  const [srsCard, setSrsCard] = useState<any | null>(null);
  const [isHeaderVisible, setIsHeaderVisible] = useState(true);
  const [showSettingsPopover, setShowSettingsPopover] = useState(false);
  
  const containerRef = useRef<HTMLDivElement>(null);
  const hoveredElementRef = useRef<HTMLElement | null>(null);
  const dictionaryLookupRequestRef = useRef(0);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsKeepAliveRef = useRef<any>(null);
  const wordAudioRef = useRef<WordAudioPlayback | null>(null);
  // Los cuatro bordes de la palabra, no solo arriba y abajo: en vertical el diccionario
  // se coloca a un lado, y para eso hacen falta el izquierdo y el derecho.
  const [popupPos, setPopupPos] = useState({ x: 10, y: 10, anchorBottom: false, targetTop: 10, targetBottom: 10, targetLeft: 10, targetRight: 10 });
  const [popupMaxHeight, setPopupMaxHeight] = useState(Math.max(160, window.innerHeight - 24));
  /*
    El ancho de la tarjeta. Era fijo en 380 px, y por eso en vertical se mudaba al rincón
    opuesto cuando por el lado leído quedaban 370: diez píxeles de diferencia la mandaban a
    tapar texto sin leer. Ahora se encoge hasta `ANCHO_MINIMO_POPUP` antes que mudarse.
  */
  const [popupMaxWidth, setPopupMaxWidth] = useState(ANCHO_POPUP);
  const [viewportRevision, setViewportRevision] = useState(0);
  const dictPopupRef = useRef<HTMLDivElement | null>(null);
  const [isTtsPlaying, setIsTtsPlaying] = useState(false);
  const [toast, setToast] = useState({ show: false, message: '', type: 'success' });
  const toastTimerRef = useRef<any>(null);

  const engineApiRef = useRef<ReaderEngineApi | null>(null);
  const [isReadAloudOpen, setIsReadAloudOpen] = useState(false);
  // Height the read-aloud player takes at the bottom: the page leaves it free while it is open. The
  // web reader follows the player up when the bars show; the native page keeps its low place (a
  // relayout there takes about half a second, and the page bar covers that strip anyway).
  const [readAloudReach, setReadAloudReach] = useState({ current: 0, low: 0 });
  // Audiobookshelf audiobook of this book. It and read aloud share the bottom spot (and the reach
  // above): opening one closes the other.
  // `__openAudiobook` lo pone la ficha del shell al pulsar «Escuchar audiolibro».
  const [isAudiobookOpen, setIsAudiobookOpen] = useState(() => Boolean((book as any).__openAudiobook));
  // Quien entra por «Leer y escuchar» viene a escuchar: el audio arranca sin otro toque.
  const abrioEscuchando = Boolean((book as any).__openAudiobook);
  const audiobookAvailable = useMemo(() => isAudiobookshelfConfigured(), []);
  useEffect(() => {
    if (isReadAloudOpen) setIsAudiobookOpen(false);
  }, [isReadAloudOpen]);

  // ── Alineación texto-audio ──────────────────────────────────────────────
  // Con alineación, el texto y el audio van juntos: desde una frase se pone el audio
  // ahí, y si el usuario quiere, el texto va detrás del audio. El índice se reconstruye
  // al abrir el libro, porque empareja los cues con el texto de ahora y no con el de
  // cuando se alineó.
  const [alignment, setAlignment] = useState<LoadedAlignment | null>(null);
  /*
    El índice, también en una referencia.

    Lo lee quien marca la frase que suena, y eso corre varias veces por segundo desde
    un `useCallback` que no debe rehacerse: si dependiera del estado, cada carga de
    alineación crearía una función nueva y el reproductor volvería a engancharse.
  */
  const alignmentRef = useRef<LoadedAlignment | null>(null);
  /** Lector nativo: la última frase que se le pidió resaltar, para no repetirla. */
  const cueNativoRef = useRef<number | null>(null);
  /** El audiolibro cuya alineación ya se pidió al servidor en esta apertura. */
  const alineacionPedidaRef = useRef<string | null>(null);
  alignmentRef.current = alignment;
  const [followsAudio, setFollowsAudio] = useState(false);
  /*
    Seguir el texto se enciende una vez; apartarlo a mano lo suspende, no lo apaga.

    El mando sigue siendo uno solo, el del reproductor. Esto no es un segundo
    interruptor: mientras el seguimiento está encendido, en cuanto el usuario pasa una
    página o desplaza el texto por su cuenta, se deja de mover solo y se le ofrece
    volver. Antes, el siguiente párrafo se lo arrancaba de las manos, y la única salida
    era apagar el seguimiento y acordarse de volver a encenderlo.
  */
  const [seguimientoSuspendido, setSeguimientoSuspendido] = useState(false);
  const audioSeekRef = useRef<((seconds: number) => void) | null>(null);
  const [lineaSonando, setLineaSonando] = useState('');
  const lineaSonandoRef = useRef('');
  /** El último párrafo al que llevó el audio: evita repetir el salto en cada tick. */
  const lastFollowedRef = useRef<number | null>(null);
  /** Para avisar una sola vez de que ese tramo no está alineado, y no en cada tick. */
  const warnedUnalignedRef = useRef(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isVoiceSettingsOpen, setIsVoiceSettingsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const showToast = useCallback((message: string, type = 'success') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ show: true, message, type });
    toastTimerRef.current = setTimeout(() => {
      setToast(prev => ({ ...prev, show: false }));
    }, 3500);
  }, []);

  // Reabierto aquí porque llegó una página más adelante leída en otro aparato (App).
  useEffect(() => {
    if (!book.__progresoDeOtroAparato) return;
    showToast(lang === 'es' ? 'Sigues donde lo dejaste en el otro aparato.' : 'Picked up where you left off on your other device.', 'info');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The last read-aloud error, for the player in the notification (cleared when the voice goes on).
  const [readAloudError, setReadAloudError] = useState('');
  const readAloud = useReadAloud({
    apiRef: engineApiRef,
    voice: settings.audioVoiceOption,
    onError: (code) => {
      const es = lang === 'es';
      const android = Capacitor.isNativePlatform();
      let message = es ? 'No se pudo leer en voz alta.' : 'Could not read aloud.';
      if (/EDGE_TTS_FAILED/.test(code)) {
        message = es
          ? 'No se pudo conectar con la voz neural (necesita internet). Inténtalo de nuevo.'
          : 'Could not reach the neural voice (needs internet). Try again.';
      } else if (/JAPANESE_VOICE_MISSING|TTS_UNAVAILABLE/.test(code)) {
        message = android
          ? (es ? 'No hay voz japonesa. Instálala en Ajustes de Android → Texto a voz.' : 'No Japanese voice. Install one in Android Settings → Text-to-speech.')
          : (es ? 'No hay voz japonesa en este equipo. Elige Nanami o Keita en los ajustes de voz.' : 'No Japanese voice on this computer. Pick Nanami or Keita in the voice settings.');
      }
      showToast(message, 'error');
      setReadAloudError(message);
    },
  });
  useEffect(() => {
    if (readAloud.status === 'playing') setReadAloudError('');
  }, [readAloud.status]);
  useReadAloudPlayer({
    readAloud,
    open: isReadAloudOpen,
    book,
    chapter: engineApiRef.current?.getSections()[currentProgress.currSection]?.title || '',
    settings,
    lang,
    error: readAloudError,
    onClose: () => { readAloud.stop(); setIsReadAloudOpen(false); },
    onReturn: (message) => showToast(message, 'info'),
  });

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(err => {
        console.error(`Error attempting to enable full-screen mode: ${err.message}`);
      });
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen();
      }
    }
  }, []);

  const handleToggleCompleted = useCallback(async () => {
    const isCompleted = book.status === 'completed';
    if (isCompleted) {
      if (onUpdateBookDetails) {
        await onUpdateBookDetails(book.id, { status: 'reading' });
      }
      showToast(lang === 'es' ? 'Libro marcado como en progreso' : 'Book marked as in progress', 'success');
    } else {
      if (onUpdateBookDetails) {
        await onUpdateBookDetails(book.id, { status: 'completed' });
        onUpdateProgress(book.id, currentProgress.currSection, currentProgress.lastIndex, 100);
      }
      showToast(lang === 'es' ? '¡Libro completado al 100%!' : 'Book marked as 100% completed!', 'success');
    }
  }, [book.id, book.status, onUpdateBookDetails, onUpdateProgress, currentProgress.currSection, currentProgress.lastIndex, lang, showToast]);

  const handleConfirmJump = useCallback(() => {
    if (jumpPosition < 0 || jumpPosition > currentProgress.totalChars) {
      showToast(lang === 'es' ? 'Posición no válida' : 'Invalid position', 'warning');
      return;
    }
    skipNextReadingPositionRef.current = true;
    setTargetCharPosition(jumpPosition);
    setTimeout(() => setTargetCharPosition(null), 100);
    setIsJumpModalOpen(false);
    showToast(lang === 'es' ? `Saltando a posición ${jumpPosition}` : `Jumping to position ${jumpPosition}`, 'success');
  }, [jumpPosition, currentProgress.totalChars, lang, showToast]);

  useEffect(() => {
    // Automatically hide header after 1.5 seconds when entering reader mode
    const timer = setTimeout(() => {
      setIsHeaderVisible(false);
    }, 1500);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    // El tema resuelto y no el guardado: con «Sistema» el guardado no es ninguno de
    // los tres, y el lector se quedaba con el suyo de antes.
    // Only follow a real change of the app theme, not a variant of the same base.
    if (baseReaderTheme(readerSettings.theme) !== appTheme) {
      rawSetReaderSetting('theme', appTheme);
    }
  }, [appTheme, readerSettings.theme, rawSetReaderSetting]);

  useEffect(() => {
    if (!isGalleryOpen || bookImages.length === 0) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        setGalleryIndex(prev => Math.max(0, prev - 1));
      } else if (e.key === 'ArrowRight') {
        setGalleryIndex(prev => Math.min(bookImages.length - 1, prev + 1));
      } else if (e.key === 'Escape') {
        setIsGalleryOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isGalleryOpen, bookImages.length]);

  const triggerTtuKeyboardAction = useCallback((code: string, key: string) => {
    try {
      const downEvent = new KeyboardEvent('keydown', {
        code,
        key,
        bubbles: true,
        cancelable: true
      });
      document.dispatchEvent(downEvent);
      return true;
    } catch (e) {
      console.error('[Yoru] Keyboard action failed:', e);
      return false;
    }
  }, []);

  const handleOpenExtensionSettings = useCallback(() => {
    // The quick settings sheet would otherwise stay open underneath and bleed through the modal.
    setShowSettingsPopover(false);
    setIsExtSettingsOpen(true);
  }, []);

  useEffect(() => {
    if (selectedWord && selectedWord.basicForm) {
      setSrsCard(db.getSrsCard(selectedWord.basicForm));
    } else {
      setSrsCard(null);
    }
  }, [selectedWord]);

  useEffect(() => {
    return () => {
      wordAudioRef.current?.stop();
      wordAudioRef.current = null;
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      clearInterval(ttsKeepAliveRef.current);
      if (ttsAudioRef.current) {
        ttsAudioRef.current.pause();
        ttsAudioRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    window.__yoruTheme = appTheme;
  }, [appTheme]);

  const handleSelection = useCallback(async () => {
    const selectionObj = window.getSelection();
    if (!selectionObj || selectionObj.rangeCount === 0) return;
    const selectedText = selectionObj.toString().trim();
    
    if (selectedText && selectedText.length > 0 && selectedText.length <= 12) {
      const sentenceText = getSentenceFromSelection(selectionObj);
      const requestId = ++dictionaryLookupRequestRef.current;
      const range = selectionObj.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      
      const x = Math.max(10, Math.min(window.innerWidth - 390, rect.left));
      const top = rect.top;
      const bottom = rect.bottom;
      
      const anchorBottom = top > window.innerHeight / 2;
      const y = anchorBottom ? top - 6 : bottom + 6;
      
      setPopupPos({ x, y, anchorBottom, targetTop: rect.top, targetBottom: rect.bottom, targetLeft: rect.left, targetRight: rect.right });
      setDictLoading(true);
      setSelectedWord({
        surface: selectedText,
        basicForm: selectedText,
        reading: '',
        sentenceText
      });

      try {
        const entry = await lookupWord(selectedText);
        if (requestId === dictionaryLookupRequestRef.current) setDictEntry(entry);
      } catch (error) {
        if (requestId === dictionaryLookupRequestRef.current) {
          console.error('Dictionary selection lookup failed:', error);
          setDictEntry(null);
        }
      } finally {
        if (requestId === dictionaryLookupRequestRef.current) setDictLoading(false);
      }
    }
  }, []);

  // rectOverride: where the word is on screen when the span is not (native reader).
  const triggerWordLookup = useCallback(async (wordSpan: HTMLElement, rectOverride?: DOMRect) => {
    const wordId = wordSpan.getAttribute('data-word') || wordSpan.getAttribute('wordId') || wordSpan.innerText;
    if (!wordId) return;
    
    let word = wordId;
    let reading = wordSpan.getAttribute('data-reading') || '';
    if (wordId.includes(':')) {
      const parts = wordId.split(':');
      word = parts[0];
      reading = parts[1];
    }
    
    if (selectedWord && selectedWord.basicForm === word && selectedWord.reading === reading) {
      return;
    }
    
    const rect = rectOverride || wordSpan.getBoundingClientRect();
    const requestId = ++dictionaryLookupRequestRef.current;
    const x = Math.max(10, Math.min(window.innerWidth - 390, rect.left));
    const top = rect.top;
    const bottom = rect.bottom;
    const anchorBottom = top > window.innerHeight / 2;
    const y = anchorBottom ? top - 6 : bottom + 6;
    
    setPopupPos({ x, y, anchorBottom, targetTop: rect.top, targetBottom: rect.bottom, targetLeft: rect.left, targetRight: rect.right });
    setDictLoading(true);
    
    // Surface text without furigana (<rt>/<rp>), e.g. 彼女 instead of 彼女ヒロイン
    const surfaceClone = wordSpan.cloneNode(true) as HTMLElement;
    surfaceClone.querySelectorAll('rt, rp').forEach(node => node.remove());
    const surface = (surfaceClone.textContent || '').trim() || wordSpan.innerText;

    setSelectedWord({
      surface,
      basicForm: word,
      reading: reading,
      sentenceText: getSentenceFromElement(wordSpan)
    });
    
    try {
      const entry = await lookupWord(word, reading, wordSpan.getAttribute('data-pos') || '');
      if (requestId !== dictionaryLookupRequestRef.current) return;
      setDictEntry(entry);
    } catch (error) {
      if (requestId === dictionaryLookupRequestRef.current) {
        console.error('Dictionary lookup failed:', error);
        setDictEntry(null);
      }
    } finally {
      if (requestId === dictionaryLookupRequestRef.current) setDictLoading(false);
    }
  }, [selectedWord]);

  // "Also" chips in the popup: show another word with the same spelling or reading.
  const lookupAlternative = useCallback(async (term: string, reading: string) => {
    const requestId = ++dictionaryLookupRequestRef.current;
    setDictLoading(true);
    setSelectedWord((current: any) => current ? { ...current, basicForm: term, reading } : current);
    try {
      const entry = await lookupWord(term, reading);
      if (requestId === dictionaryLookupRequestRef.current) setDictEntry(entry);
    } catch (error) {
      if (requestId === dictionaryLookupRequestRef.current) setDictEntry(null);
    } finally {
      if (requestId === dictionaryLookupRequestRef.current) setDictLoading(false);
    }
  }, []);

  useEffect(() => {
    setShowAllSenses(false);
    setShowAllFreqs(false);
  }, [selectedWord?.basicForm, selectedWord?.reading]);

  React.useLayoutEffect(() => {
    const popup = dictPopupRef.current;
    if (!selectedWord || !popup) return;

    const margin = 12;
    const gap = 8;

    // Phones: dock the popup to the screen edge opposite the word (bottom sheet / top sheet),
    // so the tapped word and the lines next to it stay visible.
    // Solo en táctil: una ventana de escritorio estrecha no es un móvil, y ahí la tarjeta tiene
    // que salir junto a la palabra, no en el borde contrario de la pantalla.
    const esTactil = Capacitor.isNativePlatform()
      || (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);
    if (window.innerWidth < 768 && esTactil) {
      // Stay clear of the status bar / gesture bar (edge-to-edge insets injected by Capacitor).
      const rootStyle = getComputedStyle(document.documentElement);
      const safeTop = parseFloat(rootStyle.getPropertyValue('--safe-area-inset-top')) || 0;
      const safeBottom = parseFloat(rootStyle.getPropertyValue('--safe-area-inset-bottom')) || 0;
      const wordInUpperHalf = (popupPos.targetTop + popupPos.targetBottom) / 2 < window.innerHeight / 2;
      const available = wordInUpperHalf
        ? window.innerHeight - safeBottom - popupPos.targetBottom - gap - margin
        : popupPos.targetTop - safeTop - gap - margin;
      // Under a third of the screen, so most of the page (and the highlighted word) stays in view.
      const maxHeight = Math.max(140, Math.min(Math.round(window.innerHeight * 0.28), available));
      const top = wordInUpperHalf ? window.innerHeight - safeBottom - margin : safeTop + margin;
      setPopupMaxHeight(current => current === maxHeight ? current : maxHeight);
      setPopupPos(current => current.x === margin && current.y === top && current.anchorBottom === wordInUpperHalf
        ? current
        : { ...current, x: margin, y: top, anchorBottom: wordInUpperHalf });
      return;
    }

    /*
      La regla: el diccionario se pone sobre lo que **ya has leído**, nunca sobre lo que
      viene. Para eso hay que saber hacia dónde se lee, y eso no se deduce de las
      coordenadas de la palabra: hay que mirar el modo de escritura.

      Antes se decidía solo por el hueco —debajo si cabía, y si no encima—. En texto
      horizontal eso lo deja casi siempre tapando los renglones siguientes. Y en
      vertical era peor: la tarjeta mide 380 px y se plantaba a la izquierda de la
      palabra, que en japonés vertical es justo por donde sigue el texto. Medido en el
      lector, tapaba tres columnas enteras de lo que estabas a punto de leer.

      Horizontal: lo leído queda arriba, así que se prefiere arriba.
      Vertical, que se lee de derecha a izquierda: lo leído queda a la derecha, así que
      va a la derecha, y el alto se alinea con la palabra en vez de pegarse a un borde.

      Cuando por el lado leído no cabe —una palabra en la primera columna de la página,
      pegada al borde derecho, o en la primera línea— antes se mandaba al **extremo**
      contrario de la pantalla. Quedaba lejísimos de la palabra, y zams (26 nov 2026) la
      quiere cerca: ahora va justo al otro lado de la palabra, pegada a ella (debajo en
      horizontal, a su izquierda en vertical). Ver posicionPopupHorizontal y
      posicionPopupVertical.
    */
    const bounds = popup.getBoundingClientRect();

    /*
      Modo «clásico»: el cálculo tal como era antes de la regla de arriba. Decide solo por
      el hueco —debajo de la palabra si cabe, y si no encima— y no mira el modo de
      escritura. Tapa lo que viene, pero la tarjeta queda pegada a la palabra, y a zams le
      sirve así en algunos libros. Se elige en Ajustes del libro.
    */
    if (readerSettings.dictPopupPlacement === 'clasico') {
      const spaceAbove = Math.max(0, popupPos.targetTop - margin - gap);
      const spaceBelow = Math.max(0, window.innerHeight - popupPos.targetBottom - margin - gap);
      const preferredHeight = Math.min(popup.scrollHeight, 360);
      const placeBelow = spaceBelow >= preferredHeight || spaceBelow >= spaceAbove;
      const maxHeightClasico = Math.max(120, Math.min(window.innerHeight - margin * 2, Math.max(spaceAbove, spaceBelow)));
      const leftClasico = Math.min(Math.max(margin, popupPos.x), Math.max(margin, window.innerWidth - bounds.width - margin));
      const topClasico = placeBelow ? popupPos.targetBottom + gap : Math.max(margin, popupPos.targetTop - gap);

      setPopupMaxHeight(current => current === maxHeightClasico ? current : maxHeightClasico);
      setPopupPos(current => current.x === leftClasico && current.y === topClasico && current.anchorBottom === !placeBelow
        ? current
        : { ...current, x: leftClasico, y: topClasico, anchorBottom: !placeBelow });
      return;
    }

    let maxHeight = Math.max(120, Math.min(window.innerHeight - margin * 2,
      Math.max(popupPos.targetTop - margin - gap, window.innerHeight - popupPos.targetBottom - margin - gap)));
    let left: number;
    let top: number;
    let anchorBottom: boolean;

    if (readerSettings.vertical) {
      const sitio = sitioEnVertical({
        anchoVentana: window.innerWidth,
        altoVentana: window.innerHeight,
        palabra: {
          top: popupPos.targetTop,
          bottom: popupPos.targetBottom,
          left: popupPos.targetLeft,
          right: popupPos.targetRight,
        },
        anchoDeseado: ANCHO_POPUP,
        altoTarjeta: bounds.height,
        margen: margin,
        hueco: gap,
        anchoMinimo: ANCHO_MINIMO_POPUP,
      });
      left = sitio.left;
      top = sitio.top;
      anchorBottom = false;
      setPopupMaxWidth(current => current === sitio.ancho ? current : sitio.ancho);
    } else {
      // Pegada a la palabra: encima si cabe y, si no, justo debajo (ver posicionPopupHorizontal).
      setPopupMaxWidth(current => current === ANCHO_POPUP ? current : ANCHO_POPUP);
      const sitio = sitioEnHorizontal({
        anchoVentana: window.innerWidth,
        altoVentana: window.innerHeight,
        palabra: {
          top: popupPos.targetTop,
          bottom: popupPos.targetBottom,
          left: popupPos.targetLeft,
          right: popupPos.targetRight,
        },
        anchoTarjeta: bounds.width,
        altoPrevisto: Math.min(popup.scrollHeight, 360),
        margen: margin,
        hueco: gap,
        altoMinimo: 120,
      });
      left = sitio.left;
      top = sitio.top;
      anchorBottom = sitio.encima;
      maxHeight = sitio.altoMaximo;
    }

    setPopupMaxHeight(current => current === maxHeight ? current : maxHeight);
    setPopupPos(current => current.x === left && current.y === top && current.anchorBottom === anchorBottom
      ? current
      : { ...current, x: left, y: top, anchorBottom });
  }, [selectedWord, dictLoading, dictEntry, popupPos.x, popupPos.targetTop, popupPos.targetBottom,
    popupPos.targetLeft, popupPos.targetRight, readerSettings.vertical,
    readerSettings.dictPopupPlacement, viewportRevision]);

  useEffect(() => {
    const handleResize = () => setViewportRevision(revision => revision + 1);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    // Handle selection-based dictionary lookup (bubbles up to window)
    const handleMouseUp = () => {
      const selectionObj = window.getSelection();
      if (!selectionObj) return;
      const anchorNode = selectionObj.anchorNode;
      if (!anchorNode) return;
      
      const contentArea = document.querySelector('.book-content-container');
      if (contentArea && contentArea.contains(anchorNode)) {
        handleSelection();
      }
    };

    const handleDblClick = () => {
      setTimeout(handleMouseUp, 80);
    };

    // Tracks target element and triggers if Shift is held down
    const handleMouseOver = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      hoveredElementRef.current = target;
      
      if (e.shiftKey) {
        const wordSpan = target.closest('[data-word], [wordId], .jiten-word') as HTMLElement;
        if (wordSpan) {
          triggerWordLookup(wordSpan);
        }
      }
    };

    const handleMouseMove = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      hoveredElementRef.current = target;
      
      if (e.shiftKey) {
        const wordSpan = target.closest('[data-word], [wordId], .jiten-word') as HTMLElement;
        if (wordSpan) {
          triggerWordLookup(wordSpan);
        }
      }
    };

    // Global KeyDown to support pressing Shift while hovering
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      /*
        Shift no es solo «mira esta palabra»: escribiendo japonés con un IME es la tecla de
        pasar a katakana y la de las mayúsculas del romaji, así que se pulsa a cada rato. Sin
        esto, teclear en el buscador del libro iba abriendo el diccionario encima del panel una
        y otra vez. Con el foco en un recuadro, o con el IME componiendo, Shift es suyo.
      */
      if (componiendoConIME(e) || escribiendoEnAlgo()) return;
      if (e.key === 'Shift') {
        if (hoveredElementRef.current) {
          const wordSpan = hoveredElementRef.current.closest('[data-word], [wordId], .jiten-word') as HTMLElement;
          if (wordSpan) {
            triggerWordLookup(wordSpan);
          }
        }
      }
    };

    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('touchend', handleMouseUp);
    window.addEventListener('dblclick', handleDblClick);
    window.addEventListener('mouseover', handleMouseOver);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('keydown', handleGlobalKeyDown);

    return () => {
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('touchend', handleMouseUp);
      window.removeEventListener('dblclick', handleDblClick);
      window.removeEventListener('mouseover', handleMouseOver);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('keydown', handleGlobalKeyDown);
    };
  }, [handleSelection, triggerWordLookup]);

  // A selection made on the native page (long press) is not a DOM selection: the plugin draws it.
  const nativeSelectionRef = useRef(false);
  /** Ends the text selection, in the WebView or on the native page, and hides its toolbar. */
  const endSelection = useCallback(() => {
    window.getSelection()?.removeAllRanges();
    if (nativeSelectionRef.current) {
      nativeSelectionRef.current = false;
      void NativeReader.clearSelection().catch(() => {});
    }
    setSelection(null);
  }, []);

  const handleNativeSelection = useCallback((sel: NativeTextSelection | null) => {
    if (!sel) {
      if (nativeSelectionRef.current) {
        nativeSelectionRef.current = false;
        setSelection(null);
      }
      return;
    }
    nativeSelectionRef.current = true;
    setSelectedWord(null);
    setSelection({
      visible: true,
      native: true,
      rect: { x: (sel.rect.left + sel.rect.right) / 2, y: sel.rect.top, bottom: sel.rect.bottom },
      paragraphId: sel.paragraphId,
      text: sel.text,
      offsets: sel.offsets,
      visibleText: sel.visibleText,
    });
  }, []);

  const handleCopyText = useCallback(() => {
    if (!selection) return;
    navigator.clipboard.writeText(selection.text);
    showToast(lang === 'es' ? 'Texto copiado al portapapeles' : 'Text copied to clipboard', 'success');
    endSelection();
  }, [selection, lang, endSelection]);

  const handleToggleBookmark = useCallback((paragraphId: number, content: string) => {
    let next;
    const exists = bookmarks.find(b => b.paragraphId === paragraphId);
    if (exists) {
      next = bookmarks.filter(b => b.paragraphId !== paragraphId);
      showToast(lang === 'es' ? 'Marcador eliminado' : 'Bookmark removed', 'success');
    } else {
      next = [...bookmarks, { paragraphId, content }];
      showToast(lang === 'es' ? 'Marcador guardado' : 'Bookmark saved', 'success');
    }
    setBookmarks(next);
    db.saveBookBookmarks(book.id, next);
  }, [bookmarks, book.id, lang]);

  // ── Page bookmarks (ReadEra-style ribbons) ──
  // A page is bookmarked when a bookmark sits on the paragraph at its top (the one progress keeps).
  const pageParagraph = currentProgress.lastIndex;
  const isPageBookmarked = bookmarks.some((b) => b.paragraphId === pageParagraph);
  const handleTogglePageBookmark = useCallback(() => {
    const exists = bookmarks.some((b) => b.paragraphId === pageParagraph);
    const next = exists
      ? bookmarks.filter((b) => b.paragraphId !== pageParagraph)
      : [...bookmarks, { paragraphId: pageParagraph, content: bookParagraphText(book, pageParagraph).slice(0, 120), page: true, createdAt: new Date().toISOString() }];
    showToast(exists ? (lang === 'es' ? 'Marcador eliminado' : 'Bookmark removed') : (lang === 'es' ? 'Página marcada' : 'Page bookmarked'), 'success');
    setBookmarks(next);
    db.saveBookBookmarks(book.id, next);
  }, [bookmarks, pageParagraph, book, lang, showToast]);
  const handleRemoveBookmark = useCallback((bm: { paragraphId: number }) => {
    const next = bookmarks.filter((b) => b.paragraphId !== bm.paragraphId);
    setBookmarks(next);
    db.saveBookBookmarks(book.id, next);
  }, [bookmarks, book.id]);
  // Where each bookmark is on the page bar (characters before its paragraph).
  const bookChapters = book.chapters;
  const paragraphChars = useMemo(() => bookParagraphChars({ chapters: bookChapters }), [bookChapters]);
  const bookmarkMarks = useMemo(() => Array.from(new Set(
    bookmarks.map((b) => paragraphChars[b.paragraphId]).filter((chars): chars is number => Number.isFinite(chars)),
  )), [bookmarks, paragraphChars]);
  const describeBookmark = useCallback((bm: { paragraphId: number }) => {
    const sections = engineApiRef.current?.getSections() || [];
    const section = sections.find((s) => bm.paragraphId >= s.startParagraphId && bm.paragraphId <= s.lastIndex);
    const percent = currentProgress.totalChars > 0 && Number.isFinite(paragraphChars[bm.paragraphId])
      ? ` · ${Math.floor((paragraphChars[bm.paragraphId] / currentProgress.totalChars) * 100)} %`
      : '';
    return `${section?.title || (lang === 'es' ? 'Marcador' : 'Bookmark')}${percent}`;
  }, [paragraphChars, currentProgress.totalChars, lang]);

  // ── Highlights & notes ──
  const [highlights, setHighlights] = useState<BookHighlight[]>(() => (book as any).highlights || []);
  const [noteDraft, setNoteDraft] = useState<{ highlight: BookHighlight; isNew: boolean } | null>(null);

  const saveHighlights = useCallback((next: BookHighlight[]) => {
    setHighlights(next);
    void db.saveBookHighlights(book.id, next);
  }, [book.id]);

  /*
    Borra un subrayado desde el panel «Subrayados y notas».

    Hasta ahora solo se podía quitar abriendo su nota y vaciándola, que es el camino largo y no
    se le ocurre a nadie. El panel pide confirmación en la propia fila antes de llamar aquí.
  */
  const handleDeleteHighlight = useCallback((item: BookHighlight) => {
    saveHighlights(highlights.filter((h) => h.id !== item.id));
    showToast(lang === 'es' ? 'Subrayado borrado' : 'Highlight deleted', 'success');
  }, [highlights, saveHighlights, showToast, lang]);

  /** Adds a highlight, replacing any that overlap it in the same paragraph. */
  const withHighlight = useCallback((list: BookHighlight[], item: BookHighlight) => [
    ...list.filter((h) => h.id === item.id || !(h.paragraphId === item.paragraphId && h.start < item.end && item.start < h.end)).filter((h) => h.id !== item.id),
    item,
  ], []);

  const highlightFromSelection = useCallback((color: HighlightColor): BookHighlight | null => {
    if (!selection?.offsets || !selection.visibleText) return null;
    return {
      id: newHighlightId(),
      paragraphId: selection.paragraphId,
      start: selection.offsets.start,
      end: selection.offsets.end,
      text: selection.visibleText,
      color,
      createdAt: new Date().toISOString(),
    };
  }, [selection]);

  const handleHighlightSelection = useCallback((color: HighlightColor) => {
    const item = highlightFromSelection(color);
    if (!item) return;
    saveHighlights(withHighlight(highlights, item));
    endSelection();
    showToast(lang === 'es' ? 'Subrayado guardado' : 'Highlight saved', 'success');
  }, [highlightFromSelection, saveHighlights, withHighlight, highlights, lang, showToast, endSelection]);

  const handleNoteSelection = useCallback(() => {
    const item = highlightFromSelection('yellow');
    if (!item) return;
    endSelection();
    // Selecting inside a saved highlight edits its note (a long press on it, on the phone).
    const existing = highlights.find((h) => h.paragraphId === item.paragraphId && h.start < item.end && item.start < h.end);
    if (existing) setNoteDraft({ highlight: existing, isNew: false });
    else setNoteDraft({ highlight: item, isNew: true });
  }, [highlightFromSelection, endSelection, highlights]);

  /** Reads aloud from the selected text instead of from the top of the page (like ReadEra). */
  const handleReadFromSelection = useCallback(() => {
    if (!selection) return;
    const from = { paragraphId: selection.paragraphId, offset: selection.offsets?.start ?? 0 };
    endSelection();
    setIsReadAloudOpen(true);
    if (readAloud.status === 'idle') readAloud.start(from);
    else {
      // The native reader builds what it reads from the page on screen once reading is idle.
      readAloud.stop();
      window.setTimeout(() => readAloud.start(from), 150);
    }
  }, [selection, endSelection, readAloud]);

  // Draw saved highlights on whatever paragraphs are rendered; redraw when the page content changes.
  useEffect(() => {
    const content = engineApiRef.current?.getContent();
    if (!content) return;
    const paint = () => {
      const byColor = new Map<HighlightColor, Range[]>(HIGHLIGHT_COLORS.map((c) => [c.id, []]));
      for (const item of highlights) {
        const block = content.querySelector(`p.chapter-content[index="${item.paragraphId}"]`);
        const range = block ? rangeForOffsets(block, item.start, item.end) : null;
        if (range) byColor.get(item.color)?.push(range);
      }
      byColor.forEach((ranges, color) => setNamedHighlight(highlightCssName(color), ranges));
    };
    paint();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(paint, 60);
    });
    observer.observe(content, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [highlights]);

  useEffect(() => () => {
    HIGHLIGHT_COLORS.forEach((c) => setNamedHighlight(highlightCssName(c.id), null));
  }, []);

  /** Opens the section holding a paragraph and turns to it (and to a range inside it, when given). */
  // Carga la alineación guardada de este libro, si la hay. Hace falta que el motor haya
  // montado las secciones, porque los cues se emparejan con los párrafos tal como los
  // numera el lector.
  const loadAlignment = useCallback(async () => {
    const sections = engineApiRef.current?.getSections();
    if (!sections?.length) return;
    const resultado = await prepareAlignment(book.id, book.chapters || [], sections, lang);
    if (resultado && 'ok' in resultado) {
      setAlignment(resultado.ok);
      // Con alineación, lo esperado es que el texto vaya detrás del audio sin tocar nada.
      setFollowsAudio(true);
      if (resultado.ok.notice) showToast(resultado.ok.notice, 'info');
      return;
    }
    if (resultado && 'error' in resultado) {
      setAlignment(null);
      showToast(resultado.error, 'error');
      return;
    }

    /*
      No hay nada guardado: se le pide al servidor de Yoru la de este audiolibro.

      Es lo que hace que «Leer y escuchar» funcione solo. La alineación va por
      audiolibro, así que hace falta saber cuál es el de este libro; si el reproductor
      todavía lo está buscando, el aviso de `AUDIOBOOK_LINK_EVENT` vuelve a llamar aquí
      cuando lo encuentre. Se pregunta una vez por audiolibro y apertura: un servidor
      que no la tiene no la va a tener dentro de dos segundos.
    */
    setAlignment(null);
    const itemId = getAudiobookLink(book.id)?.itemId;
    if (!itemId || alineacionPedidaRef.current === itemId) return;
    alineacionPedidaRef.current = itemId;
    const remota = await descargarAlineacion(itemId);
    if (remota.tipo === 'sin-respuesta') {
      alineacionPedidaRef.current = null; // que se pueda volver a intentar
      return;
    }
    if (remota.tipo === 'no-hay') {
      showToast(lang === 'es'
        ? 'Este audiolibro todavía no tiene el texto sincronizado. Suena igual, pero sin resaltado.'
        : 'This audiobook has no synced text yet. It plays, but nothing is highlighted.', 'info');
      return;
    }
    const construida = buildFromSrt(remota.srt, remota.nombre, book.chapters || [], sections, lang);
    if ('error' in construida) {
      // El audiolibro está alineado, pero contra otra edición del texto.
      showToast(construida.error, 'info');
      return;
    }
    await saveAlignmentSrt(book.id, remota.srt, remota.nombre);
    setAlignment(construida.ok);
    setFollowsAudio(true);
    if (construida.ok.notice) showToast(construida.ok.notice, 'info');
  }, [book.id, book.chapters, lang, showToast]);

  useEffect(() => {
    if (!isAudiobookOpen || alignment) return;
    void loadAlignment();
    // El reproductor vincula el audiolibro por su cuenta la primera vez; cuando lo haga,
    // ya se puede pedir su alineación.
    const alVincular = (e: Event) => {
      if ((e as CustomEvent).detail?.bookId === book.id) void loadAlignment();
    };
    window.addEventListener(AUDIOBOOK_LINK_EVENT, alVincular);
    return () => window.removeEventListener(AUDIOBOOK_LINK_EVENT, alVincular);
  }, [isAudiobookOpen, alignment, loadAlignment, book.id]);

  /** El usuario eligió el `.srt` que dejó el alineador. */
  const handleImportSrt = useCallback(async (file: File) => {
    const sections = engineApiRef.current?.getSections();
    if (!sections?.length) return;
    const srt = await file.text();
    const resultado = buildFromSrt(srt, file.name, book.chapters || [], sections, lang);
    if ('error' in resultado) {
      // El veredicto manda: una alineación que su propio generador da por mala no se
      // guarda siquiera. Más vale no tener audio sincronizado que tenerlo mintiendo.
      showToast(resultado.error, 'error');
      return;
    }
    await saveAlignmentSrt(book.id, srt, file.name);
    setAlignment(resultado.ok);
    setFollowsAudio(true);
    showToast(
      resultado.ok.notice
        || (lang === 'es' ? 'Alineación cargada: el texto ya puede seguir al audio.'
          : 'Alignment loaded: the text can now follow the audio.'),
      resultado.ok.notice ? 'info' : 'success',
    );
  }, [book.id, book.chapters, lang, showToast]);

  /*
    Marca el párrafo que está sonando y desmarca el de antes.

    Se hace tocando la clase en el DOM, sin pasar por React. El audio avisa varias
    veces por segundo, y repintar a ese ritmo un libro paginado es inviable: la
    paginación por columnas se recalcula en cada repintado y el texto daría saltos.
    Aquí son dos operaciones: quitar una clase y poner otra.

    Marcar no es seguir. La marca se pone siempre que haya alineación, aunque el
    usuario tenga el seguimiento apagado o se haya ido a leer a otra parte: saber
    cuál suena es útil precisamente cuando vas por tu cuenta. Lo que no se hace sin
    permiso es mover la vista; de eso sigue encargándose `followsAudio`.
  */
  const sonandoRef = useRef<{ id: number; cue: number; elemento: Element } | null>(null);
  const marcarParrafoSonando = useCallback((paragraphId: number | null, cueIndex = -1) => {
    const actual = sonandoRef.current;
    /*
      No basta con comparar los números: el motor rehace el capítulo entero al cambiar
      de página, de tamaño de letra o de orientación, y en ese momento el párrafo
      marcado deja de existir aunque siga sonando el mismo. Mirando `isConnected` se
      vuelve a marcar el nuevo; comparando solo el número, el resaltado desaparecía
      hasta la frase siguiente.
    */
    if (actual && actual.id === paragraphId && actual.cue === cueIndex && actual.elemento.isConnected) return;
    if (actual) actual.elemento.classList.remove('is-sonando');
    sonandoRef.current = null;
    if (paragraphId === null) {
      pintarFrase(null);
      return;
    }
    const elemento = engineApiRef.current?.getContent()?.querySelector(`p.chapter-content[index="${paragraphId}"]`);
    if (!elemento) {
      pintarFrase(null);
      return;
    }

    /*
      La frase si se puede, el párrafo si no.

      Resaltar la frase exacta es lo que de verdad ayuda: un párrafo de dieciocho
      líneas marcado entero no dice por dónde va el narrador. Pero el anclaje puede no
      resolver —el motor acaba de rehacer el capítulo, o el texto del DOM no es
      exactamente el que se indexó— y entonces no se deja de marcar nada: se cae al
      párrafo, que es lo que había antes y sigue siendo útil.
    */
    const índice = alignmentRef.current?.index;
    const rango = (índice && cueIndex >= 0)
      ? rangoDeFrase(elemento, índice.offsetInParagraph[cueIndex], índice.lengthOfCue[cueIndex])
      : null;
    if (!pintarFrase(rango)) elemento.classList.add('is-sonando');
    sonandoRef.current = { id: paragraphId, cue: cueIndex, elemento };
  }, []);

  /** Sin alineación no hay nada que suene: que no se quede una marca colgada. */
  useEffect(() => {
    if (!alignment) marcarParrafoSonando(null);
  }, [alignment, marcarParrafoSonando]);

  /** El audio avanzó: marcar lo que suena y, si el texto va detrás, llevarlo allí. */
  const handleAudioTime = useCallback((ms: number) => {
    if (!alignment) return;
    const donde = paragraphAtTime(alignment.index, ms);
    // El texto de la frase, para el reproductor grande. Solo al cambiar de frase.
    const linea = donde ? donde.cue.text : '';
    if (lineaSonandoRef.current !== linea) {
      lineaSonandoRef.current = linea;
      setLineaSonando(linea);
    }

    /*
      Android: la página la dibuja el motor nativo y no es DOM, así que marcar un `<p>`
      no pinta nada. Ahí se le pide al motor que lleve la página a la frase y la
      resalte, que es lo que ya hace con la lectura en voz alta. Se pide una vez por
      frase, no en cada aviso del audio. Si el usuario apagó el seguimiento o apartó la
      página a mano, no se toca: en el nativo resaltar es ir a esa página.
    */
    const nativo = engineApiRef.current;
    if (nativo?.revealParagraph) {
      if (!followsAudio || seguimientoSuspendido) return;
      const cue = donde ? donde.cue.index : -1;
      const cueAnterior = cueNativoRef.current;
      if (cueAnterior === cue) return;
      cueNativoRef.current = cue;
      if (!donde) { nativo.clearReveal?.(); return; }
      const índice = alignment.index;
      /*
        Solo es un salto si el audio saltó (otro capítulo, arrastrar la barra). La frase
        que sigue a la anterior es leer escuchando, y cuenta: marcándolas todas como
        salto, en Android no se sumaba ni un carácter mientras sonaba el audiolibro.
      */
      if (cueAnterior === null || cue !== cueAnterior + 1) skipNextReadingPositionRef.current = true;
      nativo.revealParagraph(donde.sectionIndex, donde.paragraphId, (parrafo) =>
        rangoDeFrase(parrafo, índice.offsetInParagraph[cue], índice.lengthOfCue[cue]));
      return;
    }

    marcarParrafoSonando(donde ? donde.paragraphId : null, donde ? donde.cue.index : -1);
    if (!followsAudio) return;
    if (!donde) {
      // Ahí no hay texto alineado. **No se salta a ojo**: el lector se queda donde está
      // y se dice una vez. Un salto aproximado en un libro para aprender japonés
      // enseña mal, y es peor que no moverse.
      if (!warnedUnalignedRef.current) {
        warnedUnalignedRef.current = true;
        showToast(lang === 'es' ? 'Este tramo del audio no está alineado.'
          : 'This stretch of the audio is not aligned.', 'info');
      }
      return;
    }
    warnedUnalignedRef.current = false;
    if (lastFollowedRef.current === donde.paragraphId) return;
    lastFollowedRef.current = donde.paragraphId;

    /*
      Antes se saltaba al párrafo en cuanto cambiaba. Ahora se pregunta si hace falta.

      En lectura continua la frase vive en una banda y el texto solo se mueve cuando se
      sale de ella: así la narración avanza unos renglones sin arrastrar la página en
      cada frase. En paginada no hay banda que valga, o está en la página o no está.
      Y si el usuario apartó el texto a mano, no se mueve nada.
    */
    const api = engineApiRef.current;
    const contenido = api?.getContent();
    const elemento = contenido?.querySelector(`p.chapter-content[index="${donde.paragraphId}"]`);
    if (contenido && elemento) {
      const caja = contenido.getBoundingClientRect();
      const frase = elemento.getBoundingClientRect();
      // El eje por el que se desplaza: el vertical japonés en lectura continua corre en X.
      const ejeY = contenido.scrollHeight > contenido.clientHeight + 2;
      const tapado = (isReadAloudOpen || isAudiobookOpen) ? readAloudReach.current : 0;
      const { mover } = decidirSeguimiento({
        modo: seguimientoSuspendido ? 'suspendido' : 'siguiendo',
        estrategia: api?.isPaginated() ? 'visibilidad' : 'comodidad',
        frase: ejeY ? { inicio: frase.top, fin: frase.bottom } : { inicio: frase.left, fin: frase.right },
        ventana: ejeY ? { inicio: caja.top, fin: caja.bottom } : { inicio: caja.left, fin: caja.right },
        // La barra del reproductor tapa el borde de abajo: una frase detrás de los
        // mandos no está visible por mucho que caiga dentro de la caja.
        margenFin: ejeY ? tapado : 0,
      });
      if (!mover) return;
    } else if (seguimientoSuspendido) {
      return;
    }
    goToParagraphAnywhere(donde.paragraphId);
  }, [followsAudio, alignment, lang, showToast, marcarParrafoSonando, seguimientoSuspendido,
    isReadAloudOpen, isAudiobookOpen, readAloudReach]);

  /*
    Mover el texto a mano suspende el seguimiento.

    Se escuchan los gestos del usuario, no el desplazamiento: el propio seguimiento mueve
    la página, y si mirásemos `scroll` se suspendería él solo en cuanto hiciera su trabajo.
    El paso de página llega por `onPageTurn`, que el motor solo dispara cuando lo pide
    alguien (toque, tecla o arrastre); los saltos de la búsqueda o del audio no pasan por ahí.
  */
  const suspenderSeguimiento = useCallback(() => {
    if (!followsAudio) return;
    setSeguimientoSuspendido(true);
  }, [followsAudio]);

  useEffect(() => {
    if (!followsAudio) return;
    const esDelLector = (e: Event) => {
      const destino = e.target as Node | null;
      const contenido = engineApiRef.current?.getContent();
      return !!contenido && !!destino && contenido.contains(destino);
    };
    const alGesto = (e: Event) => { if (esDelLector(e)) suspenderSeguimiento(); };
    window.addEventListener('wheel', alGesto, { capture: true, passive: true });
    window.addEventListener('touchmove', alGesto, { capture: true, passive: true });
    return () => {
      window.removeEventListener('wheel', alGesto, true);
      window.removeEventListener('touchmove', alGesto, true);
    };
  }, [followsAudio, suspenderSeguimiento]);

  /** Encender o apagar el seguimiento siempre parte de cero. */
  useEffect(() => { setSeguimientoSuspendido(false); }, [followsAudio]);

  /*
    Lector nativo: al apagar el seguimiento, apartar la página o cerrar el audiolibro, el
    resaltado se quita y la próxima frase se vuelve a pedir aunque sea la misma.
  */
  useEffect(() => {
    cueNativoRef.current = null;
    if (!isAudiobookOpen || !followsAudio || seguimientoSuspendido) engineApiRef.current?.clearReveal?.();
  }, [isAudiobookOpen, followsAudio, seguimientoSuspendido]);

  /** «Volver a la narración»: retomar el seguimiento y llevar el texto allí ya. */
  const volverALaNarracion = useCallback(() => {
    setSeguimientoSuspendido(false);
    lastFollowedRef.current = null;
    const id = sonandoRef.current?.id;
    if (id !== undefined) goToParagraphAnywhere(id);
  }, []);

  /** Desde la frase elegida, poner el audiolibro justo ahí. */
  const handleListenFromSelection = useCallback(() => {
    if (!alignment || !selection) return;
    const ms = timeOfParagraph(alignment.index, selection.paragraphId);
    const saltar = audioSeekRef.current;
    if (ms === null || !saltar) {
      showToast(lang === 'es' ? 'Esa parte no tiene audio alineado.'
        : 'That part has no aligned audio.', 'info');
      return;
    }
    // Mientras el audio va a donde lee el usuario, el texto no debe moverse solo.
    lastFollowedRef.current = selection.paragraphId;
    saltar(ms / 1000);
    endSelection();
  }, [alignment, selection, lang, showToast, endSelection]);

  const goToParagraphAnywhere = useCallback((paragraphId: number, offsets?: { start: number; end: number }) => {
    const api = engineApiRef.current;
    if (!api) return;
    const sectionIndex = api.getSections().findIndex((s) => paragraphId >= s.startParagraphId && paragraphId <= s.lastIndex);
    skipNextReadingPositionRef.current = true;
    api.goToParagraph(sectionIndex >= 0 ? sectionIndex : api.getCurrentSection(), paragraphId);
    if (offsets) {
      window.setTimeout(() => {
        const block = api.getContent()?.querySelector(`p.chapter-content[index="${paragraphId}"]`);
        const range = block ? rangeForOffsets(block, offsets.start, offsets.end) : null;
        if (range) api.revealRange(range);
      }, 150);
    }
  }, []);

  /**
   * Al capítulo de al lado, por su primer párrafo. En los extremos solo avisa.
   *
   * El salto va **por el número de capítulo**, que ya lo sabemos, y no por el de
   * párrafo. Pasando por `goToParagraphAnywhere` había que volver a averiguar de qué
   * capítulo era ese párrafo, y eso falla justo donde más duele: un capítulo sin texto
   * —una ilustración, una portadilla— tiene un rango vacío que no contiene ni su
   * propio primer párrafo, así que no se encontraba, el salto se quedaba donde estaba
   * y la tecla parecía muerta. En un sentido sí y en el otro no, según de qué lado
   * cayera el capítulo vacío.
   */
  const cambiarCapitulo = useCallback((direccion: 1 | -1) => {
    const api = engineApiRef.current;
    if (!api) return;
    const secciones = api.getSections();
    const destino = capituloVecino(secciones, api.getCurrentSection(), direccion);
    if (destino === null) {
      showToast(direccion > 0
        ? (lang === 'es' ? 'Es el último capítulo.' : 'This is the last chapter.')
        : (lang === 'es' ? 'Es el primer capítulo.' : 'This is the first chapter.'), 'info');
      return;
    }
    skipNextReadingPositionRef.current = true;
    api.goToParagraph(destino, secciones[destino].startParagraphId);
  }, [lang, showToast]);

  const handleExportHighlights = useCallback(() => {
    const text = exportHighlights(book.title || '', highlights, lang);
    void navigator.clipboard.writeText(text).then(
      () => showToast(lang === 'es' ? 'Subrayados copiados' : 'Highlights copied', 'success'),
      () => showToast(lang === 'es' ? 'No se pudo copiar' : 'Could not copy', 'error'),
    );
  }, [book.title, highlights, lang, showToast]);

  const handleBookmarkSelection = useCallback(() => {
    if (!selection) return;
    handleToggleBookmark(selection.paragraphId, selection.text);
    endSelection();
  }, [selection, handleToggleBookmark, endSelection]);

  useEffect(() => {
    const handleSelectionChange = () => {
      const selectionObj = window.getSelection();
      if (!selectionObj || selectionObj.isCollapsed || !selectionObj.rangeCount) {
        // The native page's selection is not in the DOM: an empty DOM selection says nothing about it.
        if (!nativeSelectionRef.current) setSelection(null);
        return;
      }
      
      const text = selectionObj.toString().trim();
      if (!text) {
        if (!nativeSelectionRef.current) setSelection(null);
        return;
      }



      const anchorP = selectionObj.anchorNode?.parentElement?.closest('[index]');
      const focusP = selectionObj.focusNode?.parentElement?.closest('[index]');
      if (!anchorP || !focusP || anchorP !== focusP) {
        setSelection(null);
        return;
      }

      const paragraphId = parseInt(anchorP.getAttribute('index') || '0', 10);
      const range = selectionObj.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      // Offsets in the paragraph's visible text (no furigana) so the highlight can be drawn again later.
      const startOffset = offsetInBlock(anchorP, range.startContainer, range.startOffset);
      const endOffset = offsetInBlock(anchorP, range.endContainer, range.endOffset);
      const offsets = startOffset >= 0 && endOffset > startOffset ? { start: startOffset, end: endOffset } : null;

      setSelection({
        visible: true,
        rect: { x: rect.left + rect.width / 2, y: rect.top },
        paragraphId,
        text,
        offsets,
        visibleText: offsets && anchorP.matches('p.chapter-content') ? blockText(anchorP).slice(offsets.start, offsets.end) : null,
      });
    };

    document.addEventListener('selectionchange', handleSelectionChange);
    return () => {
      document.removeEventListener('selectionchange', handleSelectionChange);
    };
  }, []);

  const flushPendingReadingStats = useCallback((sessionsToAdd = 0) => {
    const tracker = readingTrackerRef.current;
    const chars = tracker.pendingChars;
    const seconds = tracker.pendingSeconds;
    if (chars === 0 && seconds === 0 && sessionsToAdd === 0) return;
    // Solo se vacía: guardar es cosa de la cuenta automática (`useAutoReadingStats`).
    tracker.pendingChars = 0;
    tracker.pendingSeconds = 0;
  }, []);

  const finalizeReadingSession = useCallback(() => {
    const tracker = readingTrackerRef.current;
    if (!tracker.active) return;

    tracker.active = false;
    tracker.paused = false;
    tracker.lastTickAt = 0;
    const sessionChars = tracker.totalChars;
    const sessionSeconds = tracker.totalSeconds;
    const hasReading = sessionChars > 0 || sessionSeconds > 0;

    flushPendingReadingStats(hasReading ? 1 : 0);

    setSession((previous) => ({
      ...previous,
      isActive: false,
      isPaused: false,
      charsRead: sessionChars,
      readingTime: sessionSeconds,
      speed: sessionSeconds >= 10 ? Math.round((sessionChars * 3600) / sessionSeconds) : 0,
    }));
  }, [flushPendingReadingStats]);
  finalizeReadingSessionRef.current = finalizeReadingSession;

  useEffect(() => {
    const onPageHide = () => finalizeReadingSessionRef.current();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      finalizeReadingSessionRef.current();
    };
  }, []);

  // Count foreground reading time and save light-weight daily checkpoints.
  useEffect(() => {
    if (!session.isActive || session.isPaused) return;

    const resetClock = () => { readingTrackerRef.current.lastTickAt = 0; };
    const interval = window.setInterval(() => {
      const tracker = readingTrackerRef.current;
      if (!tracker.active || tracker.paused) return;
      if (document.visibilityState !== 'visible' || !document.hasFocus()) {
        tracker.lastTickAt = 0;
        return;
      }

      const now = performance.now();
      if (tracker.lastTickAt === 0) {
        tracker.lastTickAt = now;
        return;
      }

      // Ignore long event-loop stalls (sleep/background throttling) instead of inflating reading time.
      tracker.partialSecondMs += Math.min(now - tracker.lastTickAt, 1500);
      tracker.lastTickAt = now;
      const wholeSeconds = Math.floor(tracker.partialSecondMs / 1000);
      if (wholeSeconds < 1) return;
      tracker.partialSecondMs -= wholeSeconds * 1000;
      tracker.totalSeconds += wholeSeconds;
      tracker.pendingSeconds += wholeSeconds;

      // Each update re-renders the whole reader: every second only while the session panel is open.
      if (tracker.totalSeconds % 5 !== 0 && sidebarModeRef.current !== 'session') {
        if (tracker.pendingSeconds >= 15) flushPendingReadingStats();
        return;
      }
      setSession((previous) => {
        const readingTime = tracker.totalSeconds;
        return {
          ...previous,
          readingTime,
          speed: readingTime >= 10 ? Math.round((tracker.totalChars * 3600) / readingTime) : 0,
        };
      });

      if (tracker.pendingSeconds >= 15) flushPendingReadingStats();
    }, 1000);

    window.addEventListener('focus', resetClock);
    window.addEventListener('blur', resetClock);
    document.addEventListener('visibilitychange', resetClock);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', resetClock);
      window.removeEventListener('blur', resetClock);
      document.removeEventListener('visibilitychange', resetClock);
      readingTrackerRef.current.lastTickAt = 0;
    };
  }, [session.isActive, session.isPaused, flushPendingReadingStats]);

  const handleToggleSession = useCallback(() => {
    const tracker = readingTrackerRef.current;
    if (!tracker.active) {
      tracker.active = true;
      tracker.paused = false;
      tracker.lastPosition = currentProgress.currChars;
      tracker.furthestPosition = currentProgress.currChars;
      tracker.lastTickAt = 0;
      tracker.partialSecondMs = 0;
      tracker.pendingChars = 0;
      tracker.pendingSeconds = 0;
      tracker.totalChars = 0;
      tracker.totalSeconds = 0;
      setSession({
        isActive: true,
        isPaused: false,
        readingTime: 0,
        charsRead: 0,
        speed: 0,
        initialChars: currentProgress.currChars,
      });
      return;
    }

    tracker.paused = !tracker.paused;
    tracker.lastPosition = currentProgress.currChars;
    tracker.furthestPosition = Math.max(tracker.furthestPosition, currentProgress.currChars);
    tracker.lastTickAt = 0;
    if (tracker.paused) flushPendingReadingStats();
    setSession((previous) => ({ ...previous, isPaused: tracker.paused }));
  }, [currentProgress.currChars, flushPendingReadingStats]);

  const handleToggleReadingMeasurement = useCallback(() => {
    if (readingTrackerRef.current.active) {
      finalizeReadingSessionRef.current();
    } else {
      handleToggleSession();
    }
  }, [handleToggleSession]);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      const popup = document.querySelector('.dict-popup');
      if (popup && !popup.contains(e.target as Node)) {
        setSelectedWord(null);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  /*
    Aquí vivían tres cosas que solo servían al botón de Anki del diccionario, que ya no
    está: preguntarle a AnkiConnect si la palabra ya tenía tarjeta, el efecto que lo
    hacía en cada palabra, y abrir el navegador de Anki en esa palabra.

    De paso se va una llamada a AnkiConnect **en cada palabra que se miraba**, que
    existía solo para decidir si el botón ponía «Añadir» o «Ver».

    Mandar una palabra a Anki sigue ahí, con la tecla A, y la integración entera sigue
    en Ajustes → Diccionarios y vocabulario.
  */
  const handleMineToAnki = async () => {
    if (isPhoneUI()) return;
    if (!selectedWord) return;

    const uploadMediaToAnki = async (host: string, filename: string, base64Data: string) => {
      try {
        const res = await fetch(host, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'storeMediaFile',
            version: 6,
            params: { filename, data: base64Data }
          })
        });
        return await res.json();
      } catch (e) {
        console.error('Error uploading media:', e);
        return null;
      }
    };

    const uploadMediaUrlToAnki = async (host: string, filename: string, downloadUrl: string) => {
      try {
        const res = await fetch(host, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'storeMediaFile',
            version: 6,
            params: { filename, url: downloadUrl }
          })
        });
        return await res.json();
      } catch (e) {
        console.error('Error downloading media:', e);
        return null;
      }
    };

    const getAnkiFurigana = (token: any, keepLeadingSpace = false) => {
      if (!token) return '';
      if (!token.alignment) return token.surface || '';
      
      let result = '';
      token.alignment.forEach((part: any) => {
        if (part.type === 'kanji') {
          result += ` ${part.text}[${part.ruby}]`;
        } else {
          result += part.text;
        }
      });
      return keepLeadingSpace ? result : result.trim();
    };

    const getSentenceAnkiFurigana = (sentenceTokens: any[]) => {
      return sentenceTokens.map(tok => {
        if (tok.isLineBreak) return ' ';
        if (!tok.isWord) return tok.surface || '';
        return getAnkiFurigana(tok, true);
      }).join('');
    };

    const savedV2 = localStorage.getItem('anki_settings_v2');
    const ankiSettingsV2 = savedV2 ? JSON.parse(savedV2) : null;

    let host = 'http://127.0.0.1:8765';
    let deck = 'sentence mining';
    let noteType = 'Lapis';
    let rawTags = 'yoru-reader';
    let fieldsConfig = {
      Expression: '{expression}',
      ExpressionFurigana: '{furigana}',
      ExpressionReading: '{reading}',
      ExpressionAudio: '{audio}',
      SelectionText: '{popup-selection-text}',
      MainDefinition: '{meaning}',
      DefinitionPicture: '',
      Sentence: '{sentence}',
      SentenceFurigana: '{sentence-furigana}',
      SentenceAudio: '',
      Picture: '{screenshot}',
    };

    if (ankiSettingsV2) {
      host = ankiSettingsV2.host || host;
      rawTags = ankiSettingsV2.tags || rawTags;
      const config = ankiSettingsV2.expression || {};
      deck = config.deck || deck;
      noteType = config.noteType || noteType;
      if (config.fields && Object.keys(config.fields).length > 0) {
        fieldsConfig = config.fields;
      }
    } else {
      const saved = localStorage.getItem('anki_settings');
      if (saved) {
        const legacy = JSON.parse(saved);
        host = legacy.host || host;
        deck = legacy.deck || deck;
        noteType = legacy.noteType || noteType;
        rawTags = legacy.tags || rawTags;
        fieldsConfig = {
          [legacy.wordField || 'Expression']: '{expression}',
          [legacy.readingField || 'Reading']: '{reading}',
          [legacy.meaningField || 'Meaning']: '{meaning}',
          [legacy.sentenceField || 'Sentence']: '{sentence}'
        } as any;
      }
    }

    const sentenceText = selectedWord.sentenceText || selectedWord.surface;
    const sentenceTokens = (await tokenizeText(sentenceText)).flat();
    const wordTokens = (await tokenizeText(selectedWord.basicForm)).flat();
    const activeWordToken = wordTokens[0] || selectedWord;

    const definitionsAsStrings = dictEntry && dictEntry.definitions
      ? dictEntry.definitions.map((d: any) => typeof d === 'string' ? d : (d.glossary || ''))
      : [];

    const meaning = definitionsAsStrings.join('<br>');
    
    const isBilingual = (defText: string) => {
      const SPA_DIACRITICS = /[áéíóúüñÁÉÍÓÚÜÑ¿¡]/u;
      const SPA_WORDS = /\b(de|del|el|la|los|las|en|un|una|unos|unas|con|por|para|que|es|son|su|sus|se|al|como|más|no|si|lo|le|les|muy|también|pero|cuando|este|esta|estos|estas|fue|ser|hay|ya|porque|aunque|donde|mientras|entre)\b/i;
      const ENG_WORDS = /\b(the|of|to|and|a|in|is|for|on|with|as|by|at|an|be|this|that|from|it|are|or|if|but|after|before|during|while|have|has|had|not|also|can|will|its|was|were|been|one|two|three|four|five|used|made|when|which|who|what|where|how)\b/i;
      return SPA_DIACRITICS.test(defText) || SPA_WORDS.test(defText) || ENG_WORDS.test(defText);
    };

    const allDefs = definitionsAsStrings;
    const bilingualDefs = allDefs.filter((d: string) => isBilingual(d));
    const monolingualDefs = allDefs.filter((d: string) => !isBilingual(d));

    const meaningBilingual = bilingualDefs.join('<br>') || meaning;
    const monolingualPrimary = monolingualDefs[0] || '';
    const monolingualExtra = monolingualDefs.slice(1).join('<br>') || '';

    const wordFurigana = getAnkiFurigana(activeWordToken);
    const sentenceFurigana = getSentenceAnkiFurigana(sentenceTokens);

    const fieldsConfigValues = Object.values(fieldsConfig);
    const hasScreenshot = fieldsConfigValues.includes('{screenshot}');
    const hasAudio = fieldsConfigValues.includes('{audio}');
    const hasSentenceAudio = fieldsConfigValues.includes('{sentence-audio}');

    let screenshotHTML = '';
    if (hasScreenshot && containerRef.current) {
      try {
        const popup = document.querySelector('.dict-popup') as HTMLElement;
        if (popup) popup.style.setProperty('display', 'none', 'important');
        await new Promise(r => setTimeout(r, 80));
        
        const bgColor = window.getComputedStyle(containerRef.current).backgroundColor;
        const canvas = await html2canvas(containerRef.current, {
          backgroundColor: bgColor || '#0d0d0f',
          logging: false,
          useCORS: true
        });
        
        if (popup) popup.style.display = '';
        
        const base64 = canvas.toDataURL('image/png').split(',')[1];
        const filename = `yoru_snap_${Date.now()}.png`;
        await uploadMediaToAnki(host, filename, base64);
        screenshotHTML = `<img src="${filename}">`;
      } catch (e) {
        console.error('Screenshot generation failed:', e);
      }
    }

    let audioHTML = '';
    if (hasAudio) {
      try {
        const filename = `yoru_audio_${Date.now()}.mp3`;
        const downloadUrl = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=ja&q=${encodeURIComponent(selectedWord.basicForm || selectedWord.surface)}`;
        await uploadMediaUrlToAnki(host, filename, downloadUrl);
        audioHTML = `[sound:${filename}]`;
      } catch (e) {
        console.error('Audio generation failed:', e);
      }
    }

    let sentenceAudioHTML = '';
    if (hasSentenceAudio) {
      try {
        const filename = `yoru_sentence_audio_${Date.now()}.mp3`;
        const downloadUrl = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=ja&q=${encodeURIComponent(sentenceText)}`;
        await uploadMediaUrlToAnki(host, filename, downloadUrl);
        sentenceAudioHTML = `[sound:${filename}]`;
      } catch (e) {
        console.error('Sentence audio generation failed:', e);
      }
    }

    const fields: Record<string, string> = {};
    for (const [fieldName, tokenTemplate] of Object.entries(fieldsConfig)) {
      if (!tokenTemplate) {
        fields[fieldName] = '';
        continue;
      }
      
      let pitchPositions = '';
      let pitchCategories = '';
      let pitchGraphs = '';
      if (dictEntry && dictEntry.pitches && dictEntry.pitches.length > 0) {
        pitchPositions = dictEntry.pitches
          .flatMap((pEntry: any) => pEntry.pitches.map((p: any) => p.position))
          .join(', ');
          
        const getPitchCategoryName = (pos: number, r: string) => {
          const morae = (r || '').match(/[ぁ-んァ-ン][ゃゅょャュョ]*/g) || [];
          const count = morae.length;
          if (pos === 0) return '平板';
          if (pos === 1) return '頭高';
          if (pos > 1) {
            if (pos === count) return '尾高';
            return '中高';
          }
          return '';
        };

        const getPitchGraphHTML = (r: string, pos: number) => {
          const morae = (r || '').match(/[ぁ-んァ-ン][ゃゅょャュョ]*/g) || [];
          if (morae.length === 0) return r || '';
          
          let html = '<span style="display: inline-flex; padding: 2px 0; font-family: monospace;">';
          morae.forEach((mora, idx) => {
            const m = idx + 1;
            let isHigh = false;
            let hasDrop = false;

            if (pos === 0) {
              isHigh = m > 1;
            } else if (pos === 1) {
              isHigh = m === 1;
              hasDrop = m === 1;
            } else if (pos > 1) {
              isHigh = m >= 2 && m <= pos;
              hasDrop = m === pos;
            }

            const borderTop = isHigh ? '1px solid currentColor' : '1px solid transparent';
            const borderRight = hasDrop ? '1px solid currentColor' : '1px solid transparent';
            const paddingRight = hasDrop ? '1px' : '0px';

            html += `<span style="border-top: ${borderTop}; border-right: ${borderRight}; padding-right: ${paddingRight}; line-height: 1.2; display: inline-block;">${mora}</span>`;
          });
          html += '</span>';
          return html;
        };
        
        pitchCategories = dictEntry.pitches
          .flatMap((pEntry: any) => pEntry.pitches.map((p: any) => getPitchCategoryName(p.position, pEntry.reading || selectedWord.reading)))
          .filter(Boolean)
          .join(', ');

        pitchGraphs = dictEntry.pitches
          .flatMap((pEntry: any) => pEntry.pitches.map((p: any) => getPitchGraphHTML(pEntry.reading || selectedWord.reading || selectedWord.surface, p.position)))
          .join('<br>');
      }

      let frequencyRank = '';
      let frequenciesDetails = '';
      if (dictEntry && dictEntry.frequencies && dictEntry.frequencies.length > 0) {
        const uniqueFreqs = getUniqueFrequencies(dictEntry.frequencies);
        frequencyRank = uniqueFreqs.map(f => f.displayValue || String(f.value)).join(', ');
        frequenciesDetails = uniqueFreqs.map(f => `${f.dictionary}: ${f.displayValue || f.value}`).join(', ');
      }

      let clozePrefix = '';
      let clozeBody = selectedWord.surface || '';
      let clozeBodyKana = selectedWord.reading || '';
      let clozeSuffix = '';
      
      const parts = sentenceText.split(selectedWord.surface);
      clozePrefix = parts[0] || '';
      clozeSuffix = parts.slice(1).join(selectedWord.surface);
      const sentenceClozeHTML = `${clozePrefix}{{c1::${clozeBody}}}${clozeSuffix}`;

      const furiganaPlain = getAnkiFurigana(activeWordToken, false);
      const sentenceFuriganaPlain = sentenceTokens.map(tok => {
        if (tok.isLineBreak) return ' ';
        if (!tok.isWord) return tok.surface || '';
        return getAnkiFurigana(tok, false);
      }).join('');

      const glossary = meaning;
      const glossaryFirst = dictEntry && dictEntry.definitions && dictEntry.definitions[0] ? dictEntry.definitions[0] : '';
      const glossaryBrief = glossaryFirst;
      const glossaryFirstBrief = glossaryFirst;
      const glossaryNoDict = meaning; 
      const glossaryPlain = meaning.replace(/<[^>]*>/g, '');
      const glossaryPlainNoDict = glossaryPlain;

      const partOfSpeechVal = dictEntry && dictEntry.partsOfSpeech ? dictEntry.partsOfSpeech.join(', ') : '';

      let pitchAccentsVal = '';
      if (dictEntry && dictEntry.pitches && dictEntry.pitches.length > 0) {
        pitchAccentsVal = dictEntry.pitches
          .flatMap((pEntry: any) => pEntry.pitches.map((p: any) => `${pEntry.reading || selectedWord.reading || ''}: [${p.position}]`))
          .join(', ');
      }

      let singleFreqBccwj = '';
      let singleFreqJpdb = '';
      let singleFreqJiten = '';
      let singleFreqVn = '';
      if (dictEntry && dictEntry.frequencies) {
        dictEntry.frequencies.forEach((f: any) => {
          const dictName = (f.dictionary || '').toLowerCase();
          const valStr = String(f.value);
          if (dictName.includes('bccwj')) singleFreqBccwj = valStr;
          else if (dictName.includes('jpdb')) singleFreqJpdb = valStr;
          else if (dictName.includes('jiten') || dictName.includes('anime')) singleFreqJiten = valStr;
          else if (dictName.includes('vn') || dictName.includes('novel')) singleFreqVn = valStr;
        });
      }

      const documentTitleVal = book.title || book.filename || '';
      const docUrlVal = `yoru://book/${book.id || 'local'}`;

      let val = tokenTemplate
        .replaceAll('{expression}', selectedWord.basicForm || selectedWord.surface)
        .replaceAll('{furigana}', wordFurigana)
        .replaceAll('{furigana-plain}', furiganaPlain)
        .replaceAll('{reading}', selectedWord.reading || '')
        .replaceAll('{audio}', audioHTML)
        .replaceAll('{popup-selection-text}', selectedWord.surface)
        .replaceAll('{sentence}', sentenceText)
        .replaceAll('{sentence-furigana}', sentenceFurigana)
        .replaceAll('{sentence-furigana-plain}', sentenceFuriganaPlain)
        .replaceAll('{sentence-audio}', sentenceAudioHTML)
        .replaceAll('{sentence-cloze}', sentenceClozeHTML)
        .replaceAll('{screenshot}', screenshotHTML)
        .replaceAll('{meaning}', meaning)
        .replaceAll('{glossary}', glossary)
        .replaceAll('{glossary-brief}', glossaryBrief)
        .replaceAll('{glossary-first}', glossaryFirst)
        .replaceAll('{glossary-first-brief}', glossaryFirstBrief)
        .replaceAll('{glossary-no-dictionary}', glossaryNoDict)
        .replaceAll('{glossary-plain}', glossaryPlain)
        .replaceAll('{glossary-plain-no-dictionary}', glossaryPlainNoDict)
        .replaceAll('{tags}', rawTags)
        .replaceAll('{pitch-accent-positions}', pitchPositions)
        .replaceAll('{pitch-accent-categories}', pitchCategories)
        .replaceAll('{pitch-accent-graphs}', pitchGraphs)
        .replaceAll('{pitch-accent-graphs-jj}', pitchGraphs)
        .replaceAll('{pitch-accents}', pitchAccentsVal)
        .replaceAll('{frequency-harmonic-rank}', frequencyRank)
        .replaceAll('{frequencies}', frequenciesDetails)
        .replaceAll('{single-frequency-number-bccwj}', singleFreqBccwj)
        .replaceAll('{single-frequency-number-jiten-anime}', singleFreqJiten)
        .replaceAll('{single-frequency-number-jpdb}', singleFreqJpdb)
        .replaceAll('{single-frequency-number-vn-freq}', singleFreqVn)
        .replaceAll('{cloze-prefix}', clozePrefix)
        .replaceAll('{cloze-body}', clozeBody)
        .replaceAll('{cloze-body-kana}', clozeBodyKana)
        .replaceAll('{cloze-suffix}', clozeSuffix)
        .replaceAll('{document-title}', documentTitleVal)
        .replaceAll('{search-query}', selectedWord.basicForm || selectedWord.surface)
        .replaceAll('{part-of-speech}', partOfSpeechVal)
        .replaceAll('{bilingual}', meaningBilingual)
        .replaceAll('{monolingual-primary}', monolingualPrimary)
        .replaceAll('{monolingual-extra}', monolingualExtra)
        .replaceAll('{clipboard-text}', selectedWord.surface)
        .replaceAll('{clipboard-image}', screenshotHTML)
        .replaceAll('{single-glossary-jmdict-spanish-2026-06-10}', glossary)
        .replaceAll('{url}', docUrlVal)
        .replaceAll('{url-plain}', docUrlVal);
      fields[fieldName] = val;
    }

    const tagsList = rawTags.split(/[\s,]+/).filter(t => t.trim().length > 0);
    if (!tagsList.includes('yoru_reader')) {
      tagsList.push('yoru_reader');
    }

    const note = {
      deckName: deck,
      modelName: noteType,
      fields: fields,
      options: { allowDuplicate: true, duplicateScope: "deck" },
      tags: tagsList
    };

    try {
      const response = await fetch(host, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'addNote', version: 6, params: { note } })
      });
      const result = await response.json();
      if (result.error) {
        showToast('Anki error: ' + result.error, 'error');
      } else {
        if (selectedWord && selectedWord.basicForm) {
          const existingCard = db.getSrsCard(selectedWord.basicForm);
          onSetWordStatus(selectedWord.basicForm, 'learning', {
            reading: selectedWord.reading || selectedWord.surface,
            sentence: selectedWord.sentenceText || selectedWord.surface || '',
            source: existingCard?.source || book?.title || 'Yoru Reader'
          });
        }
        showToast(lang === 'es' ? '¡Tarjeta de Anki creada con éxito! La palabra fue marcada como "Estudiando".' : 'Anki card created successfully! The word was marked as "Learning".', 'success');
      }
    } catch (e) {
      showToast(lang === 'es' ? 'Error de conexión con AnkiConnect. Asegúrate de tener Anki abierto.' : 'Connection error with AnkiConnect. Make sure Anki is open.', 'error');
    }
  };

  // Single words: a native recording or the device voice first (Android has no Web Speech voices).
  const reproducirPalabra = async (term: string, reading: string) => {
    wordAudioRef.current?.stop();
    wordAudioRef.current = null;
    setIsTtsPlaying(true);
    const playback = await playWordAudio(term, reading, parseFloat(settings.audioSpeed || '1.0'));
    if (playback) {
      wordAudioRef.current = playback;
      playback.ended.then(() => {
        if (wordAudioRef.current !== playback) return;
        wordAudioRef.current = null;
        setIsTtsPlaying(false);
      });
      return;
    }
    setIsTtsPlaying(false);
    reproducirTexto(reading || term);
  };

  const playSelectedWordAudio = () => {
    if (!selectedWord) return;
    const term = dictEntry?.word || selectedWord.basicForm || selectedWord.surface;
    const reading = dictEntry?.reading || (term === selectedWord.surface ? selectedWord.reading : '') || '';
    reproducirPalabra(term, reading);
  };

  const reproducirTexto = async (texto: string, vozSeleccionada?: string) => {
    if (!texto || !texto.trim()) return;

    wordAudioRef.current?.stop();
    wordAudioRef.current = null;

    if (ttsAudioRef.current) {
      ttsAudioRef.current.pause();
      ttsAudioRef.current = null;
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      clearInterval(ttsKeepAliveRef.current);
    }

    setIsTtsPlaying(true);

    const vozId = vozSeleccionada || settings.audioVoiceOption || 'Nanami';
    const speed = parseFloat(settings.audioSpeed || '1.0');

    if (window.electronAPI && window.electronAPI.speakText) {
      try {
        // Edge's free service has Nanami and Keita for Japanese (Mayu was withdrawn).
        const azureVoiceName = vozId === 'Keita' ? 'ja-JP-KeitaNeural' : 'ja-JP-NanamiNeural';

        const audioBuffer = await window.electronAPI.speakText({
          text: texto,
          voice: azureVoiceName,
          rate: speed
        });

        if (audioBuffer) {
          const blob = new Blob([audioBuffer], { type: 'audio/mp3' });
          const audioUrl = URL.createObjectURL(blob);
          const audio = new Audio(audioUrl);
          ttsAudioRef.current = audio;
          audio.onended = () => { setIsTtsPlaying(false); ttsAudioRef.current = null; };
          audio.onerror = () => { setIsTtsPlaying(false); ttsAudioRef.current = null; };
          await audio.play();
          return;
        }
      } catch (err) {
        console.warn('Edge TTS failed, falling back:', err);
      }
    }

    if (settings.azureApiKey && settings.azureApiKey.trim()) {
      try {
        const azureVoiceName = 
          vozId === 'Mayu' ? 'ja-JP-MayuNeural' : 
          vozId === 'Keita' ? 'ja-JP-KeitaNeural' : 
          'ja-JP-NanamiNeural';

        const audioUrl = await synthesizeSpeechAzure(
          texto,
          azureVoiceName,
          settings.azureApiKey,
          settings.azureRegion || 'eastus',
          speed
        );

        const audio = new Audio(audioUrl);
        ttsAudioRef.current = audio;
        audio.onended = () => { setIsTtsPlaying(false); ttsAudioRef.current = null; };
        audio.onerror = () => { setIsTtsPlaying(false); ttsAudioRef.current = null; };
        await audio.play();
        return;
      } catch (err) {
        console.warn('Azure TTS failed, falling back:', err);
      }
    }

    if ('speechSynthesis' in window) {
      const getVoicesAsync = () => new Promise<SpeechSynthesisVoice[]>((resolve) => {
        const voices = window.speechSynthesis.getVoices();
        if (voices.length > 0) return resolve(voices);
        window.speechSynthesis.addEventListener('voiceschanged', () => {
          resolve(window.speechSynthesis.getVoices());
        }, { once: true });
        setTimeout(() => resolve(window.speechSynthesis.getVoices()), 1000);
      });

      const voices = await getVoicesAsync();
      let matchedVoice: SpeechSynthesisVoice | null = null;

      const keyword = vozId.toLowerCase();
      matchedVoice = voices.find(v => {
        const name = v.name.toLowerCase();
        return v.lang.startsWith('ja') && (name.includes(keyword) || name.includes('online') || name.includes('natural'));
      }) || null;

      if (!matchedVoice) {
        matchedVoice = voices.find(v => v.lang.startsWith('ja')) || null;
      }

      if (!matchedVoice) {
        try {
          const googleTtsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=ja&q=${encodeURIComponent(texto)}`;
          const audio = new Audio(googleTtsUrl);
          ttsAudioRef.current = audio;
          audio.playbackRate = Math.min(4, Math.max(0.25, speed));
          audio.onended = () => { setIsTtsPlaying(false); ttsAudioRef.current = null; };
          audio.onerror = () => { setIsTtsPlaying(false); ttsAudioRef.current = null; };
          await audio.play();
          return;
        } catch (e) {
          console.error('Google Translate TTS fallback failed:', e);
        }
      }

      if (matchedVoice) {
        const utterance = new SpeechSynthesisUtterance(texto);
        utterance.lang = 'ja-JP';
        utterance.rate = speed;
        utterance.voice = matchedVoice;

        if (vozId === 'Keita' && matchedVoice && !matchedVoice.name.toLowerCase().includes('keita') && !matchedVoice.name.toLowerCase().includes('male')) {
          utterance.pitch = 0.72;
        } else {
          utterance.pitch = 1.0;
        }

        utterance.onstart = () => setIsTtsPlaying(true);
        utterance.onend = () => { setIsTtsPlaying(false); clearInterval(ttsKeepAliveRef.current); };
        utterance.onerror = () => { setIsTtsPlaying(false); clearInterval(ttsKeepAliveRef.current); };

        clearInterval(ttsKeepAliveRef.current);
        ttsKeepAliveRef.current = setInterval(() => {
          if (window.speechSynthesis.speaking) {
            window.speechSynthesis.pause();
            window.speechSynthesis.resume();
          } else {
            clearInterval(ttsKeepAliveRef.current);
          }
        }, 10000);

        window.speechSynthesis.speak(utterance);
      } else {
        setIsTtsPlaying(false);
      }
    } else {
      setIsTtsPlaying(false);
    }
  };

  const calculateSrsIntervals = (card: any) => {
    const c = card ? { ...card } : fsrs.createEmptyCard();
    const repeats = fsrs.repeat(c, new Date());
    
    const formatInterval = (days: number, due?: Date) => {
      if (days === 0 && due) {
        const minutes = Math.max(1, Math.round((due.getTime() - Date.now()) / 60000));
        return minutes < 60 ? `${minutes}m` : `${Math.round(minutes / 60)}h`;
      }
      if (days === 0) return '10m';
      if (days >= 30) {
        return `${Math.round(days / 30)}mo`;
      }
      return `${days}d`;
    };

    return {
      again: formatInterval(repeats[Rating.Again].scheduled_days, repeats[Rating.Again].due),
      hard: formatInterval(repeats[Rating.Hard].scheduled_days, repeats[Rating.Hard].due),
      good: formatInterval(repeats[Rating.Good].scheduled_days, repeats[Rating.Good].due),
      easy: formatInterval(repeats[Rating.Easy].scheduled_days, repeats[Rating.Easy].due),
      repeats,
    };
  };

  const srsCardPreviewKey = JSON.stringify(srsCard);
  const selectedSrsIntervals = useMemo(
    () => calculateSrsIntervals(srsCard),
    [srsCardPreviewKey, fsrs],
  );

  const handleSrsReview = (word: string, grade: number, preview?: any) => {
    const currentCard = db.getSrsCard(word);
    // A preview from the popup only carries the scheduled repeats; the readable labels
    // (again/hard/good/easy) come from the same card, so reuse the memoized intervals.
    const intervals = preview
      ? { ...(preview === selectedSrsIntervals.repeats ? selectedSrsIntervals : calculateSrsIntervals(currentCard)), repeats: preview }
      : calculateSrsIntervals(currentCard);
    const updatedCard = { 
      ...currentCard,
      ...(intervals.repeats as any)[grade] 
    };
    
    // Ensure all metadata fields are populated
    if (!updatedCard.word) updatedCard.word = word;
    if (!updatedCard.reading) updatedCard.reading = selectedWord?.reading || selectedWord?.surface || '';
    if (!updatedCard.sentence) updatedCard.sentence = selectedWord?.sentenceText || selectedWord?.sentence || '';
    if (!updatedCard.source) {
      updatedCard.source = currentCard?.source || '';
    }
    
    db.saveSrsCard(word, updatedCard);
    const previousState = getPreviousSrsState(currentCard);
    const isNew = previousState === State.New;
    db.addSrsHistory(word, grade, updatedCard.scheduled_days ?? updatedCard.interval ?? 0, updatedCard.source || '', isNew, previousState);
    syncJitenReview(word, updatedCard.reading || '', grade);
    setSrsCard(db.getSrsCard(word));
    
    if (wordStatuses[word] !== 'learning') {
      onSetWordStatus(word, 'learning');
    }
    
    const gradeName = grade === 1 ? 'Again' : grade === 2 ? 'Hard' : grade === 3 ? 'Good' : 'Easy';
    const nextText = intervals[grade === Rating.Again ? 'again' : grade === Rating.Hard ? 'hard' : grade === Rating.Easy ? 'easy' : 'good'];
    showToast(`SRS: ${gradeName} (${nextText})`, 'success');
  };

  const handleReaderKeydown = useCallback((e: KeyboardEvent) => {
    if (!e.isTrusted) return;
    if (isExtSettingsOpen || isJumpModalOpen || isGalleryOpen) return;
    // Mientras el IME compone, las flechas y el espacio recorren sus candidatos: no son del lector.
    if (componiendoConIME(e)) return;
    if (esCampoDeTexto(e.target) || escribiendoEnAlgo()) return;

    const keybindings = {
      toggleFullscreen: 'f',
      nextPage: 'ArrowRight',
      prevPage: 'ArrowLeft',
      toggleMenu: 'Escape',
      readAloud: 't',
      toggleBookmark: 'b',
      goToBookmark: 'r',
      nextChapter: 'n',
      prevChapter: 'm',
      ...(settings.keybindings || {}),
    };

    const matchKey = (boundKey: string, pressedEvent: KeyboardEvent) => {
      if (!boundKey) return false;
      const lowerBound = boundKey.toLowerCase();
      if (lowerBound === pressedEvent.key.toLowerCase()) return true;
      if (lowerBound === pressedEvent.code.toLowerCase()) return true;
      return false;
    };

    // Toggle vertical / horizontal mode (V key)
    if (e.key === 'v' || e.key === 'V') {
      e.preventDefault();
      const newVertical = !readerSettings.vertical;
      setReaderSetting('vertical', newVertical);
      setReaderSetting('direction', newVertical ? 'vertical' : 'horizontal');
      if (newVertical) setReaderSetting('paginated', true);
      onSaveSettings({ ...settings, readingOrientation: newVertical ? 'vertical' : 'horizontal' });
      showToast(lang === 'es' ? (newVertical ? 'Modo Vertical (Tategaki)' : 'Modo Horizontal (Yokogaki)') : (newVertical ? 'Vertical Mode' : 'Horizontal Mode'), 'info');
      return;
    }

    // Toggle settings popover (Q key)
    if (e.key === 'q' || e.key === 'Q') {
      e.preventDefault();
      setShowSettingsPopover(prev => !prev);
      setIsHeaderVisible(true);
      return;
    }

    // Create Anki card / Save to SRS (A key)
    if (e.key === 'a' || e.key === 'A') {
      if (selectedWord) {
        e.preventDefault();
        handleMineToAnki();
        return;
      }
    }

    // Keys the reader engine already turns pages with.
    if (ENGINE_PAGE_KEYS.has(e.key)) {
      return;
    }

    // Next page (J)
    if (e.key === 'j' || e.key === 'J') {
      e.preventDefault();
      engineApiRef.current?.turnPage(1);
      return;
    }

    // Prev page (K)
    if (e.key === 'k' || e.key === 'K') {
      e.preventDefault();
      engineApiRef.current?.turnPage(-1);
      return;
    }

    if (matchKey(keybindings.toggleFullscreen, e)) {
      e.preventDefault();
      toggleFullscreen();
      return;
    }

    if (matchKey(keybindings.nextPage, e)) {
      e.preventDefault();
      engineApiRef.current?.turnPage(1);
      return;
    }

    if (matchKey(keybindings.prevPage, e)) {
      e.preventDefault();
      engineApiRef.current?.turnPage(-1);
      return;
    }

    /*
      Guardar el sitio, volver a él y cambiar de capítulo.

      Cuatro teclas: B, R, N y M.

      Guardar y volver no estrenan nada: usan los marcadores de página que ya hay, los
      mismos que pinta la cinta y que lista la barra lateral. Una segunda lista de
      «puntos de lectura» en paralelo a los marcadores sería lo mismo con otro nombre,
      y el usuario tendría que acordarse de en cuál guardó.

      El capítulo no se invierte en vertical. El sentido de la escritura invierte lo
      espacial —la página siguiente está a la izquierda—, pero un capítulo no está a
      ningún lado: el siguiente es el siguiente, se lea como se lea.
    */
    if (matchKey(keybindings.toggleBookmark, e)) {
      e.preventDefault();
      handleTogglePageBookmark();
      return;
    }

    if (matchKey(keybindings.goToBookmark, e)) {
      e.preventDefault();
      const ultimo = bookmarks[bookmarks.length - 1];
      if (!ultimo) {
        showToast(lang === 'es' ? 'No hay ningún marcador todavía.' : 'No bookmarks yet.', 'info');
      } else {
        goToParagraphAnywhere(ultimo.paragraphId);
      }
      return;
    }

    if (matchKey(keybindings.nextChapter, e)) {
      e.preventDefault();
      cambiarCapitulo(1);
      return;
    }

    if (matchKey(keybindings.prevChapter, e)) {
      e.preventDefault();
      cambiarCapitulo(-1);
      return;
    }

    if (matchKey(keybindings.toggleMenu, e)) {
      e.preventDefault();
      setIsHeaderVisible(prev => !prev);
      return;
    }

    if (matchKey(keybindings.readAloud, e)) {
      e.preventDefault();
      if (isTtsPlaying) {
        wordAudioRef.current?.stop();
        wordAudioRef.current = null;
        if (ttsAudioRef.current) {
          ttsAudioRef.current.pause();
          ttsAudioRef.current = null;
        }
        if ('speechSynthesis' in window) {
          window.speechSynthesis.cancel();
          clearInterval(ttsKeepAliveRef.current);
        }
        setIsTtsPlaying(false);
      } else if (selectedWord && selectedWord.surface) {
        playSelectedWordAudio();
      }
      return;
    }
  }, [settings, readerSettings.vertical, setReaderSetting, onSaveSettings, lang, showToast, isExtSettingsOpen, isJumpModalOpen, isGalleryOpen, toggleFullscreen, triggerTtuKeyboardAction, isTtsPlaying, selectedWord, dictEntry, handleMineToAnki,
    bookmarks, handleTogglePageBookmark, goToParagraphAnywhere, cambiarCapitulo]);

  useEffect(() => {
    window.addEventListener('keydown', handleReaderKeydown);
    return () => {
      window.removeEventListener('keydown', handleReaderKeydown);
    };
  }, [handleReaderKeydown]);

  const colors = useMemo(() => {
    const themeName: string = readerSettings.theme || 'dark';
    return {
      light: {
        bg: '#f4f2ed',
        headerBg: '#f4f2ed',
        border: 'rgba(0, 0, 0, 0.09)',
        textMain: '#1c1b19',
        textMuted: '#7c7a75',
        cardBg: '#eae7e0',
        accent: '#8f5f0a',
        popoverBg: '#f4f2ed',
      },
      sepia: {
        bg: '#efe2c6',
        headerBg: '#efe2c6',
        border: 'rgba(74, 56, 38, 0.18)',
        textMain: '#4a3826',
        textMuted: 'rgba(74, 56, 38, 0.68)',
        cardBg: '#e6d6b5',
        accent: '#8b5a2b',
        popoverBg: '#efe2c6',
      },
      dark: {
        bg: '#08080a',
        headerBg: '#08080a',
        border: 'rgba(255, 255, 255, 0.12)',
        textMain: '#ffffff',
        textMuted: 'rgba(255, 255, 255, 0.45)',
        cardBg: 'rgba(255, 255, 255, 0.05)',
        accent: '#e0b040',
        popoverBg: '#050507',
      },
      'night-contrast': {
        bg: '#000000',
        headerBg: '#000000',
        border: 'rgba(255, 255, 255, 0.16)',
        textMain: '#ffffff',
        textMuted: 'rgba(255, 255, 255, 0.6)',
        cardBg: 'rgba(255, 255, 255, 0.06)',
        accent: '#e0b040',
        popoverBg: '#000000',
      },
      'sepia-contrast': {
        bg: '#e8d9b9',
        headerBg: '#e8d9b9',
        border: 'rgba(59, 42, 24, 0.22)',
        textMain: '#24170a',
        textMuted: 'rgba(36, 23, 10, 0.72)',
        cardBg: '#ddcba5',
        accent: '#6e4118',
        popoverBg: '#e8d9b9',
      },
      twilight: {
        bg: '#1c2230',
        headerBg: '#1c2230',
        border: 'rgba(201, 209, 224, 0.14)',
        textMain: '#c9d1e0',
        textMuted: 'rgba(201, 209, 224, 0.55)',
        cardBg: 'rgba(201, 209, 224, 0.06)',
        accent: '#f5c86b',
        popoverBg: '#171c28',
      },
      // Gris casi negro y texto blanco roto, sin tinte: el del modo limpio.
      grafito: {
        bg: '#181818',
        headerBg: '#181818',
        border: 'rgba(255, 255, 255, 0.12)',
        textMain: '#e5e5e5',
        textMuted: 'rgba(229, 229, 229, 0.55)',
        cardBg: 'rgba(255, 255, 255, 0.05)',
        accent: '#e5e5e5',
        popoverBg: '#141414',
      },
      console: {
        bg: '#000000',
        headerBg: '#000000',
        border: 'rgba(51, 255, 102, 0.2)',
        textMain: '#33ff66',
        textMuted: 'rgba(51, 255, 102, 0.55)',
        cardBg: 'rgba(51, 255, 102, 0.05)',
        accent: '#33ff66',
        popoverBg: '#000000',
      },
    }[themeName as 'light' | 'sepia' | 'dark' | 'night-contrast' | 'sepia-contrast' | 'twilight' | 'console' | 'grafito'] || {
      bg: themeName === 'custom' ? (localStorage.getItem('reader:customBg') || '#08080a') : '#08080a',
      headerBg: themeName === 'custom' ? (localStorage.getItem('reader:customBg') || '#08080a') : '#08080a',
      border: 'rgba(255, 255, 255, 0.12)',
      textMain: themeName === 'custom' ? (localStorage.getItem('reader:customText') || '#ffffff') : '#ffffff',
      textMuted: 'rgba(255, 255, 255, 0.45)',
      cardBg: 'rgba(255, 255, 255, 0.05)',
      accent: '#e0b040',
      popoverBg: '#050507',
    };
  }, [readerSettings.theme]);

  // Android back button: close the top-most panel or popup; with none open, leave the book.
  useBackHandler(true, () => {
    const steps: [boolean, () => void][] = [
      [Boolean(deckSelectorWord), () => setDeckSelectorWord(null)],
      [Boolean(selectedWord), () => setSelectedWord(null)],
      [isExtSettingsOpen, () => setIsExtSettingsOpen(false)],
      [isVoiceSettingsOpen, () => setIsVoiceSettingsOpen(false)],
      [isJumpModalOpen, () => setIsJumpModalOpen(false)],
      [isGalleryOpen, () => setIsGalleryOpen(false)],
      [isSearchOpen, () => setIsSearchOpen(false)],
      [showSettingsPopover, () => setShowSettingsPopover(false)],
      [sidebarMode !== null, () => setSidebarMode(null)],
      [isReadAloudOpen, () => { readAloud.stop(); setIsReadAloudOpen(false); }],
      [isAudiobookOpen, () => setIsAudiobookOpen(false)],
    ];
    const step = steps.find(([open]) => open);
    if (step) step[1]();
    else handleBack();
  });

  // Saving progress rewrites the whole library in IndexedDB (every book's text): never on each
  // page turn. Keep the latest position and save it after a pause, and always when leaving.
  const pendingProgressRef = useRef<[number, number, number] | null>(null);
  const progressTimerRef = useRef<number | null>(null);
  const flushProgress = useCallback(() => {
    if (progressTimerRef.current !== null) window.clearTimeout(progressTimerRef.current);
    progressTimerRef.current = null;
    const pending = pendingProgressRef.current;
    if (!pending) return;
    pendingProgressRef.current = null;
    onUpdateProgress(book.id, pending[0], pending[1], pending[2]);
  }, [book.id, onUpdateProgress]);
  const flushProgressRef = useRef(flushProgress);
  flushProgressRef.current = flushProgress;
  useEffect(() => {
    const onHidden = () => { if (document.visibilityState === 'hidden') flushProgressRef.current(); };
    const onPageHide = () => flushProgressRef.current();
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onPageHide);
      flushProgressRef.current();
    };
  }, []);

  const handleCharsUpdate = useCallback((payload: any) => {
    setCurrentProgress(payload);
    const tracker = readingTrackerRef.current;
    const position = Math.max(0, Number(payload.currChars) || 0);
    countReadingPosition(position, skipNextReadingPositionRef.current);
    if (skipNextReadingPositionRef.current) {
      skipNextReadingPositionRef.current = false;
      tracker.lastPosition = position;
      tracker.furthestPosition = Math.max(tracker.furthestPosition, position);
    } else if (tracker.active) {
      if (!tracker.paused && position > tracker.furthestPosition) {
        const addedChars = position - tracker.furthestPosition;
        tracker.totalChars += addedChars;
        tracker.pendingChars += addedChars;
        tracker.furthestPosition = position;
        setSession((previous) => ({
          ...previous,
          charsRead: tracker.totalChars,
          speed: tracker.totalSeconds >= 10
            ? Math.round((tracker.totalChars * 3600) / tracker.totalSeconds)
            : 0,
        }));
      }
      tracker.lastPosition = position;
    } else {
      tracker.lastPosition = position;
      tracker.furthestPosition = position;
    }

    const percentage = payload.totalChars > 0 ? Math.min(100, Math.floor((payload.currChars / payload.totalChars) * 100)) : 0;
    pendingProgressRef.current = [payload.currSection, payload.lastIndex, percentage];
    if (progressTimerRef.current !== null) window.clearTimeout(progressTimerRef.current);
    progressTimerRef.current = window.setTimeout(() => flushProgressRef.current(), 1500);
  }, [countReadingPosition]);

  const handleNavbarMouseLeave = useCallback(() => {
    if (!sidebarMode && !showSettingsPopover && !isJumpModalOpen && !isGalleryOpen) {
      setIsHeaderVisible(false);
    }
  }, [sidebarMode, showSettingsPopover, isJumpModalOpen, isGalleryOpen]);

  const hideBarsOnPageTurnRef = useRef(true);
  hideBarsOnPageTurnRef.current = !showSettingsPopover && !sidebarMode && !isSearchOpen;
  const handlePageTurn = useCallback((byHand?: boolean) => {
    if (hideBarsOnPageTurnRef.current) setIsHeaderVisible(false);
    // Pasar página a mano es irse por tu cuenta: el audio deja de arrastrar el texto.
    // El motor web solo avisa de los pasos a mano (sin argumento). El nativo avisa de
    // todos y dice cuáles lo fueron: sin mirar eso, el propio salto del seguimiento
    // contaba como «a mano» y el seguimiento se suspendía solo en la primera frase.
    if (byHand !== false) suspenderSeguimiento();
    // La palabra del popup se quedó en la página anterior (lector nativo, APK 1.4.9+).
    if (byHand) setSelectedWord(null);
  }, [suspenderSeguimiento]);

  const handleEngineClick = useCallback((event: React.MouseEvent) => {
    const target = event.target as HTMLElement | null;
    const wordSpan = target?.closest('[data-word], [wordId], .jiten-word') as HTMLElement | null;
    if (wordSpan) {
      triggerWordLookup(wordSpan);
      return;
    }
    setIsHeaderVisible(prev => !prev);
  }, [triggerWordLookup]);

  // Android: the native engine (NativeReaderHost) draws the book unless it is turned off in the
  // reader settings or failed for this book; then the WebView engine takes over.
  const nativeAvailable = useMemo(() => isNativeReaderAvailable(), []);
  const [nativeFailed, setNativeFailed] = useState(false);
  const useNativeEngine = nativeAvailable && readerSettings.nativeEngine !== false && !nativeFailed;
  const handleNativeTap = useCallback((closePopup: boolean) => {
    if (closePopup) setSelectedWord(null);
    // The settings card leaves the page visible around it: a tap there closes the card.
    else if (showSettingsPopover) setShowSettingsPopover(false);
    else setIsHeaderVisible(prev => !prev);
  }, [showSettingsPopover]);
  const handleNativeWordTap = useCallback((wordSpan: HTMLElement, rect: DOMRect) => {
    void triggerWordLookup(wordSpan, rect);
  }, [triggerWordLookup]);
  const handleNativeError = useCallback((message: string) => {
    console.warn('Native reader failed, using the WebView reader:', message);
    setNativeFailed(true);
    showToast(lang === 'es' ? 'El lector nativo falló; se usa el lector web.' : 'The native reader failed; using the web reader.', 'error');
  }, [lang, showToast]);
  // Switching engines mid-book: the new one starts where the other one was.
  const currentProgressRef = useRef(currentProgress);
  currentProgressRef.current = currentProgress;
  const initialEngineRef = useRef(useNativeEngine);
  const engineSwitchedRef = useRef(false);
  const engineBook = useMemo(() => {
    if (useNativeEngine !== initialEngineRef.current) engineSwitchedRef.current = true;
    if (!engineSwitchedRef.current) return book;
    const position = currentProgressRef.current;
    return {
      ...book,
      _savedSection: position.currSection,
      progress: { ...(book.progress || {}), currentChapter: position.currSection, currentPage: position.lastIndex },
    };
  }, [book, useNativeEngine]);

  return (
    <div 
      ref={containerRef}
      className={`reader-container${readerSettings.modoLimpio ? ' reader-limpio' : ''}`}
      data-theme={baseReaderTheme(readerSettings.theme || 'dark')}
      data-reader-theme={readerSettings.theme || 'dark'}
      style={{
        width: '100%',
        height: '100vh',
        background: colors.bg,
        display: 'flex',
        flexDirection: 'column',
        position: 'relative',
        overflow: 'hidden'
      }}
    >
      {/* Top hover trigger zone to show navbar */}
      {!isHeaderVisible && (
        <div 
          data-native-ignore
          onMouseEnter={() => setIsHeaderVisible(true)}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            height: '24px',
            zIndex: 9997,
            background: 'transparent',
          }}
        />
      )}

      <ReaderNavbar
        visible={isHeaderVisible}
        onClose={() => setIsHeaderVisible(false)}
        onBack={handleBack}
        onToggleToc={() => setSidebarMode('toc')}
        onToggleBookmarks={() => setSidebarMode('bookmarks')}
        onToggleSession={() => setSidebarMode('session')}
        isReadingSpeedActive={session.isActive}
        isReadingSpeedPaused={session.isPaused}
        readingSpeed={session.speed}
        onToggleReadingSpeed={handleToggleReadingMeasurement}
        onOpenSearch={() => setIsSearchOpen(true)}
        onOpenNotes={() => setSidebarMode('notes')}
        isPageBookmarked={isPageBookmarked}
        onTogglePageBookmark={handleTogglePageBookmark}
        bookAuthor={book?.author || ''}
        sectionTitle={engineApiRef.current?.getSections()[currentProgress.currSection]?.title || ''}
        isReadingAloud={isReadAloudOpen}
        onToggleReadAloud={() => {
          if (isReadAloudOpen) {
            readAloud.stop();
            setIsReadAloudOpen(false);
          } else {
            setIsReadAloudOpen(true);
            readAloud.start();
          }
        }}
        isTemporary={Boolean((book as any).isTemporary)}
        onKeep={onKeepTemporary}
        isAudiobookOpen={isAudiobookOpen}
        onToggleAudiobook={audiobookAvailable ? () => {
          if (!isAudiobookOpen && isReadAloudOpen) {
            readAloud.stop();
            setIsReadAloudOpen(false);
          }
          setIsAudiobookOpen(open => !open);
        } : undefined}
        onToggleSettings={() => setShowSettingsPopover(prev => !prev)}
        onToggleFullscreen={toggleFullscreen}
        isFullscreen={!!document.fullscreenElement}
        bookTitle={book?.title || ''}
        colors={colors}
        lang={lang}
        isBookCompleted={book.status === 'completed'}
        onToggleFlagCompleted={handleToggleCompleted}
        onOpenGallery={() => {
          if (bookImages.length === 0) {
            showToast(lang === 'es' ? 'Esta novela no contiene imágenes' : 'This novel contains no images', 'warning');
            return;
          }
          setGalleryIndex(0);
          setIsGalleryOpen(true);
        }}
        onOpenJumpModal={() => {
          setJumpPosition(currentProgress.currChars);
          setIsJumpModalOpen(true);
        }}
        onMouseLeave={handleNavbarMouseLeave}
      />

      {isHeaderVisible && showSettingsPopover && (
        <ReaderSettingsPopover
          settings={readerSettings}
          onSettingChange={setReaderSetting}
          onClose={() => setShowSettingsPopover(false)}
          onOpenExtensionSettings={handleOpenExtensionSettings}
          lang={lang}
        />
      )}

      {noteDraft && (
        <HighlightNoteDialog
          highlight={noteDraft.highlight}
          isNew={noteDraft.isNew}
          lang={lang}
          colors={colors}
          onCancel={() => setNoteDraft(null)}
          onDelete={() => {
            /*
              El mismo borrado que usa el resto del lector, con su aviso.

              Antes esto filtraba la lista aquí mismo y se quedaba callado, así que
              borrar desde la nota no decía nada y borrar desde otro sitio sí. Dos
              copias de «quitar un subrayado» son dos sitios donde arreglar el día
              que haya que tocarlo.
            */
            if (!noteDraft.isNew) handleDeleteHighlight(noteDraft.highlight);
            setNoteDraft(null);
          }}
          onSave={({ note, color }) => {
            saveHighlights(withHighlight(highlights, { ...noteDraft.highlight, note: note.trim() || undefined, color }));
            setNoteDraft(null);
          }}
        />
      )}

      {isSearchOpen && (
        <BookSearchPanel
          chapters={book.chapters || []}
          apiRef={engineApiRef}
          query={searchQuery}
          onQueryChange={setSearchQuery}
          onClose={() => setIsSearchOpen(false)}
          colors={colors}
          lang={lang}
        />
      )}

      <ReaderPageBar
        visible={isHeaderVisible && !showSettingsPopover && !isSearchOpen && !readerSettings.modoLimpio}
        currChars={currentProgress.currChars}
        totalChars={currentProgress.totalChars}
        apiRef={engineApiRef}
        onSeek={(position) => {
          skipNextReadingPositionRef.current = true;
          setTargetCharPosition(position);
          setTimeout(() => setTargetCharPosition(null), 100);
        }}
        lang={lang}
        accent={colors.accent}
        rtl={readerSettings.vertical}
        marks={bookmarkMarks}
      />

      {isPageBookmarked && !isHeaderVisible && (
        <button
          type="button"
          className="reader-page-ribbon"
          style={{ '--ribbon-color': colors.accent } as React.CSSProperties}
          onClick={handleTogglePageBookmark}
          aria-label={lang === 'es' ? 'Quitar marcador de esta página' : 'Remove page bookmark'}
          title={lang === 'es' ? 'Quitar marcador de esta página' : 'Remove page bookmark'}
        />
      )}

      {isReadAloudOpen && (
        <ReadAloudBar
          status={readAloud.status}
          rate={readAloud.rate}
          position={readAloud.position}
          sleepEndsAt={readAloud.sleepEndsAt}
          lang={lang}
          accent={colors.accent}
          onPlay={() => (readAloud.status === 'idle' ? readAloud.start() : readAloud.resume())}
          onPause={readAloud.pause}
          onSkip={readAloud.skip}
          onRate={readAloud.setRate}
          onSleep={readAloud.setSleepMinutes}
          onSettings={() => setIsVoiceSettingsOpen(true)}
          // Sube solo para dejar sitio a la barra de páginas; en modo limpio no la hay, y
          // subirla dejaba un hueco vacío bajo el reproductor (y la página se encogía para
          // dejarle sitio).
          raised={isHeaderVisible && !readerSettings.modoLimpio}
          autoHide={readAloud.status === 'playing' && !isHeaderVisible}
          onReach={setReadAloudReach}
          onClose={() => { readAloud.stop(); setIsReadAloudOpen(false); }}
        />
      )}

      {isAudiobookOpen && (
        <AudioSyncPlayer
          book={{ id: book.id, title: book.title || '', author: book.author || '' }}
          lang={lang}
          accent={colors.accent}
          raised={isHeaderVisible && !readerSettings.modoLimpio}
          autoHide={!isHeaderVisible && !readerSettings.modoLimpio}
          docked={readerSettings.modoLimpio ? { bg: colors.bg, text: colors.textMain, border: colors.border } : null}
          onReach={setReadAloudReach}
          onClose={() => setIsAudiobookOpen(false)}
          autoPlay={abrioEscuchando}
          alignment={alignment ? { name: alignment.name, notice: alignment.notice } : null}
          onImportSrt={(file) => { void handleImportSrt(file); }}
          onTimeMs={handleAudioTime}
          seekRef={audioSeekRef}
          followText={followsAudio}
          followSuspended={seguimientoSuspendido}
          onResumeFollow={volverALaNarracion}
          currentLine={lineaSonando}
          onFollowTextChange={(value) => {
            setFollowsAudio(value);
            lastFollowedRef.current = null;
            warnedUnalignedRef.current = false;
          }}
        />
      )}

      {isVoiceSettingsOpen && (
        <ReadAloudSettings
          voice={readAloud.voice}
          rate={readAloud.rate}
          sleepEndsAt={readAloud.sleepEndsAt}
          onVoice={readAloud.setVoice}
          onRate={readAloud.setRate}
          onSleep={readAloud.setSleepMinutes}
          onClose={() => setIsVoiceSettingsOpen(false)}
          colors={colors}
          lang={lang}
        />
      )}

      {useNativeEngine ? (
        <NativeReaderHost
          apiRef={engineApiRef}
          book={engineBook}
          readerSettings={readerSettings}
          colors={colors}
          rootRef={containerRef}
          targetSection={navTargetSection}
          targetParagraphId={navTargetParagraphId}
          targetCharPosition={targetCharPosition}
          onCharsUpdate={handleCharsUpdate}
          onTap={handleNativeTap}
          onWordTap={handleNativeWordTap}
          popupOpen={Boolean(selectedWord)}
          wordStatuses={wordStatuses}
          onPageTurn={handlePageTurn}
          onError={handleNativeError}
          readAloudIdle={readAloud.status === 'idle'}
          lang={lang}
          bottomReserve={(isReadAloudOpen || isAudiobookOpen ? readAloudReach.low : 0) + (readerSettings.modoLimpio ? CONTADOR_PX : 0)}
          highlights={highlights}
          onSelection={handleNativeSelection}
        />
      ) : (
        <ReaderEngine
          apiRef={engineApiRef}
          book={engineBook}
          readerSettings={readerSettings}
          targetSection={navTargetSection}
          targetParagraphId={navTargetParagraphId}
          targetCharPosition={targetCharPosition}
          onCharsUpdate={handleCharsUpdate}
          onClick={handleEngineClick}
          onPageTurn={handlePageTurn}
          wordStatuses={wordStatuses}
          colors={colors}
          bottomReserve={(isReadAloudOpen || isAudiobookOpen ? readAloudReach.current : 0) + (readerSettings.modoLimpio ? CONTADOR_PX : 0)}
        />
      )}

      {/* Jump to Position Modal */}
      {isJumpModalOpen && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0,0,0,0.6)',
          zIndex: 10020,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backdropFilter: 'blur(4px)',
        }}>
          <div style={{
            background: colors.popoverBg || '#0c0c0e',
            border: `1px solid ${colors.border || 'rgba(255,255,255,0.1)'}`,
            borderRadius: '12px',
            padding: '24px',
            width: '320px',
            boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
            color: colors.textMain,
            fontFamily: 'var(--font-ui), sans-serif',
          }}>
            <h3 style={{ margin: '0 0 16px 0', fontSize: '1.1rem', fontWeight: 600 }}>
              {lang === 'es' ? 'Ir a Posición' : 'Jump to Position'}
            </h3>
            <input
              type="number"
              value={jumpPosition}
              onChange={(e) => setJumpPosition(Number(e.target.value))}
              min={0}
              max={currentProgress.totalChars}
              style={{
                width: '100%',
                padding: '10px',
                background: 'rgba(255,255,255,0.05)',
                border: `1px solid ${colors.border || 'rgba(255,255,255,0.1)'}`,
                borderRadius: '6px',
                color: '#fff',
                fontSize: '1rem',
                marginBottom: '20px',
                outline: 'none',
              }}
              onKeyDown={(e) => {
                if (componiendoConIME(e)) return;
                if (e.key === 'Enter') handleConfirmJump();
                else if (e.key === 'Escape') setIsJumpModalOpen(false);
              }}
              autoFocus
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px' }}>
              <button
                onClick={() => setIsJumpModalOpen(false)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: colors.textMuted,
                  cursor: 'pointer',
                  fontSize: '0.9rem',
                  padding: '8px 16px',
                }}
              >
                {lang === 'es' ? 'Cancelar' : 'Cancel'}
              </button>
              <button
                onClick={handleConfirmJump}
                style={{
                  background: '#f2c866',
                  border: 'none',
                  color: '#000',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  fontWeight: 600,
                  fontSize: '0.9rem',
                  padding: '8px 16px',
                }}
              >
                {lang === 'es' ? 'Confirmar' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Image Gallery Viewer Modal */}
      {isGalleryOpen && bookImages.length > 0 && (
        <div className="reader-gallery" role="dialog" aria-modal="true" style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: '#08080a',
          zIndex: 10030,
          display: 'flex',
          color: '#fff',
          fontFamily: 'var(--font-ui), sans-serif',
          animation: 'fadeIn 0.2s ease-out',
        }}>
          <style>{`
            .gallery-sidebar::-webkit-scrollbar {
              width: 6px;
            }
            .gallery-sidebar::-webkit-scrollbar-track {
              background: transparent;
            }
            .gallery-sidebar::-webkit-scrollbar-thumb {
              background: rgba(255, 255, 255, 0.15);
              border-radius: 3px;
            }
            .gallery-sidebar::-webkit-scrollbar-thumb:hover {
              background: rgba(255, 255, 255, 0.3);
            }
          `}</style>

          {/* Close button */}
          <button
            type="button"
            className="reader-gallery-close"
            aria-label={lang === 'es' ? 'Cerrar galería' : 'Close gallery'}
            onClick={(e) => { e.stopPropagation(); setIsGalleryOpen(false); }}
            style={{
              position: 'absolute',
              top: 'calc(16px + var(--yoru-safe-top, 0px))',
              left: '16px',
              background: 'rgba(0,0,0,0.5)',
              border: 'none',
              color: '#fff',
              cursor: 'pointer',
              zIndex: 10035,
              padding: '8px',
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <X size={20} />
          </button>

          {/* Thumbnails Sidebar (Left) */}
          <div 
            className={`gallery-sidebar${bookImages.length < 2 ? " is-single" : ""}`}
            style={{
              width: '210px',
              background: '#0d0d0f',
              borderRight: '1px solid rgba(255,255,255,0.08)',
              display: 'flex',
              flexDirection: 'column',
              overflowY: 'auto',
              padding: '80px 16px 20px 16px',
              gap: '16px',
              flexShrink: 0,
              boxSizing: 'border-box',
            }}
          >
            {bookImages.map((src, idx) => (
              <div
                key={idx}
                onClick={() => setGalleryIndex(idx)}
                style={{
                  cursor: 'pointer',
                  borderRadius: '6px',
                  overflow: 'hidden',
                  border: galleryIndex === idx ? '2px solid #f2c866' : '2px solid transparent',
                  transition: 'border-color 0.15s',
                  background: '#131316',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  aspectRatio: '3/4',
                  width: '100%',
                  flexShrink: 0,
                  boxSizing: 'border-box',
                }}
              >
                <img
                  src={src}
                  alt={`Thumbnail ${idx + 1}`}
                  loading="lazy"
                  decoding="async"
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover',
                  }}
                />
              </div>
            ))}
          </div>

          {/* Main View Area (Center/Right) */}
          <div className="reader-gallery-main" style={{
            flex: 1,
            position: 'relative',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px 40px',
          }}>
            {/* Prev Arrow */}
            {galleryIndex > 0 && (
              <button
                type="button"
                className="reader-gallery-arrow is-prev"
                aria-label={lang === 'es' ? 'Imagen anterior' : 'Previous image'}
                onClick={() => setGalleryIndex(prev => prev - 1)}
                style={{
                  position: 'absolute',
                  left: '20px',
                  background: 'rgba(0,0,0,0.5)',
                  border: 'none',
                  color: '#fff',
                  cursor: 'pointer',
                  padding: '16px 12px',
                  borderRadius: '8px',
                  zIndex: 10032,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="15 18 9 12 15 6"></polyline>
                </svg>
              </button>
            )}

            {/* Main Image */}
            <div className="reader-gallery-frame" style={{
              maxWidth: '95%',
              maxHeight: '92vh',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 8px 30px rgba(0,0,0,0.7)',
              borderRadius: '8px',
              overflow: 'hidden',
              background: '#000',
            }}>
              <img
                src={bookImages[galleryIndex]}
                alt={`Image ${galleryIndex + 1}`}
                className="reader-gallery-image"
                decoding="async"
                style={{
                  maxWidth: '100%',
                  maxHeight: '92vh',
                  objectFit: 'contain',
                }}
              />
            </div>

            {/* Next Arrow */}
            {galleryIndex < bookImages.length - 1 && (
              <button
                type="button"
                className="reader-gallery-arrow is-next"
                aria-label={lang === 'es' ? 'Imagen siguiente' : 'Next image'}
                onClick={() => setGalleryIndex(prev => prev + 1)}
                style={{
                  position: 'absolute',
                  right: '20px',
                  background: 'rgba(0,0,0,0.5)',
                  border: 'none',
                  color: '#fff',
                  cursor: 'pointer',
                  padding: '16px 12px',
                  borderRadius: '8px',
                  zIndex: 10032,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="9 18 15 12 9 6"></polyline>
                </svg>
              </button>
            )}

            {/* Index Counter (Bottom) */}
            <div style={{
              marginTop: '12px',
              fontSize: '1rem',
              color: 'rgba(255,255,255,0.7)',
              background: 'rgba(0,0,0,0.6)',
              padding: '6px 16px',
              borderRadius: '20px',
              userSelect: 'none',
            }}>
              {galleryIndex + 1} / {bookImages.length}
            </div>
          </div>
        </div>
      )}

      <YoruParserSettings
        isOpen={isExtSettingsOpen}
        onClose={() => setIsExtSettingsOpen(false)}
        colors={colors}
        lang={lang}
      />

      <CharacterCounter
        currChars={currentProgress.currChars}
        totalChars={currentProgress.totalChars}
        colors={colors}
      />

      {selection && selection.visible && (
        <SelectionToolbar
          visible={selection.visible}
          position={selection.rect}
          selectedText={selection.text}
          onCopy={handleCopyText}
          onBookmark={handleBookmarkSelection}
          onHighlight={selection.offsets ? handleHighlightSelection : undefined}
          onNote={selection.offsets ? handleNoteSelection : undefined}
          onReadAloud={handleReadFromSelection}
          onListenFrom={
            // Solo si hay alineación, el reproductor está abierto y **ese** párrafo
            // está alineado. Si no lo está no se ofrece: mandar el audio a un sitio
            // aproximado es peor que no ofrecer nada.
            alignment && isAudiobookOpen
              && timeOfParagraph(alignment.index, selection.paragraphId) !== null
              ? handleListenFromSelection
              : undefined
          }
          colors={colors}
          lang={lang}
        />
      )}

      {toast.show && (
        <div style={{
          position: 'fixed',
          top: '20px',
          left: '50%',
          transform: 'translateX(-50%)',
          background: toast.type === 'error' ? 'rgba(239, 68, 68, 0.95)' : 'rgba(12, 12, 14, 0.95)',
          border: toast.type === 'error' ? '1px solid #ef4444' : `1px solid ${colors.accent}66`,
          color: '#fff',
          padding: '8px 18px',
          borderRadius: '20px',
          zIndex: 100000,
          boxShadow: '0 4px 20px rgba(0,0,0,0.6)',
          fontSize: '0.82rem',
          fontWeight: 600,
          backdropFilter: 'blur(16px)',
          letterSpacing: '0.02em',
        }}>
          {toast.message}
        </div>
      )}

      <ReaderSidebar
        mode={sidebarMode}
        onClose={() => setSidebarMode(null)}
        sections={tocEntries}
        currSection={activeTocEntry(
          tocEntries,
          // The reader counts sections (a chapter is cut into several); the index, chapters.
          engineApiRef.current?.getSections()?.[currentProgress.currSection]?.chapterIndex ?? currentProgress.currSection,
        )}
        onGoToSection={(idx: number) => {
          skipNextReadingPositionRef.current = true;
          setNavTargetSection(idx);
          requestAnimationFrame(() => setNavTargetSection(null));
        }}
        bookmarks={bookmarks}
        onGoToBookmark={(bm: any) => goToParagraphAnywhere(bm.paragraphId)}
        onToggleBookmark={handleRemoveBookmark}
        describeBookmark={describeBookmark}
        onModeChange={setSidebarMode}
        highlights={highlights}
        onGoToHighlight={(item) => goToParagraphAnywhere(item.paragraphId, item)}
        onEditHighlight={(item) => setNoteDraft({ highlight: item, isNew: false })}
        onDeleteHighlight={handleDeleteHighlight}
        onExportHighlights={handleExportHighlights}
        readingSession={session}
        onToggleSession={handleToggleSession}
        colors={colors}
        lang={lang}
      />

      {selectedWord && (
        <div 
          ref={dictPopupRef}
          className="dict-popup"
          onTouchStart={(e) => {
            const popup = e.currentTarget;
            popupSwipeRef.current = popup.scrollTop <= 0 ? e.touches[0].clientY : null;
          }}
          onTouchEnd={(e) => {
            // Phones: drag the sheet toward its screen edge to close it.
            const startY = popupSwipeRef.current;
            popupSwipeRef.current = null;
            if (startY === null || window.innerWidth >= 768) return;
            const dy = e.changedTouches[0].clientY - startY;
            if (popupPos.anchorBottom ? dy > 60 : dy < -60) setSelectedWord(null);
          }}
          style={{ 
            position: 'fixed',
            left: `${popupPos.x}px`, 
            top: `${popupPos.y}px`,
            zIndex: 99999,
            transform: popupPos.anchorBottom ? 'translateY(-100%)' : 'none',
            maxHeight: `${popupMaxHeight}px`,
            width: window.innerWidth < 768 ? 'calc(100vw - 24px)' : `min(${popupMaxWidth}px, calc(100vw - 24px))`,
            boxSizing: 'border-box',
            background: colors.popoverBg,
            border: `1px solid ${colors.border}`,
            borderRadius: '16px',
            padding: window.innerWidth < 768 ? '8px 12px' : '14px',
            boxShadow: '0 12px 32px rgba(0,0,0,0.45)',
            display: 'flex',
            flexDirection: 'column',
            overflowY: 'auto',
            writingMode: 'horizontal-tb',
            WebkitWritingMode: 'horizontal-tb',
            textOrientation: 'mixed',
            direction: 'ltr',
            textAlign: 'left'
          }}
        >
          {(() => {
            const wordStatus = wordStatuses[selectedWord.basicForm] || 'new';
            const isLearning = wordStatus === 'learning';
            const isKnown = wordStatus === 'known';
            const isIgnored = wordStatus === 'ignored';
            const es = lang === 'es';
            const headword = (!dictLoading && dictEntry?.isFromYomitan && dictEntry?.word) || selectedWord.surface;
            const headReading = (!dictLoading && dictEntry?.isFromYomitan && dictEntry?.reading) || selectedWord.reading;
            const badges = dictLoading ? [] : frequencyBadges(dictEntry?.frequencies, lang);
            const senses: any[] = !dictLoading && dictEntry?.definitions ? dictEntry.definitions : [];
            const phone = window.innerWidth < 768;
            const senseLimit = phone ? 2 : 3;
            const visibleSenses = showAllSenses ? senses : senses.slice(0, senseLimit);
            const alternatives: any[] = !dictLoading && dictEntry?.alternatives ? dictEntry.alternatives : [];
            // Only the pitch of the reading shown (御 has お, ご, おん… and the popup shows ご).
            const hira = (text: string) => (text || '').replace(/[\u30a1-\u30f6]/g, char => String.fromCharCode(char.charCodeAt(0) - 0x60));
            const pitchReading = hira(headReading || '');
            const pitchEntries = (dictEntry?.pitches || []).filter((item: any) => !pitchReading || hira(item?.reading) === pitchReading);
            const accent = dictLoading ? null : getPitchAccent(pitchEntries, pitchReading);
            const chip: React.CSSProperties = {
              fontSize: '0.7rem', padding: '2px 8px', borderRadius: '999px', whiteSpace: 'nowrap',
              border: `1px solid ${colors.border || 'rgba(255,255,255,0.1)'}`, color: colors.textMuted, background: 'transparent'
            };
            const action = (active: boolean, tint: string): React.CSSProperties => ({
              flex: 1, minWidth: 0, padding: '7px 4px', borderRadius: '10px', cursor: 'pointer', fontSize: '0.74rem', fontWeight: 700,
              whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', transition: 'all 0.15s',
              background: active ? `${tint}26` : colors.cardBg,
              border: `1px solid ${active ? `${tint}99` : colors.border}`,
              color: active ? tint : colors.textMuted
            });
            let previousDictionary = '';

            /*
              La tarjeta de Jiten.

              Leyendo en modo Jiten, la botonera es la suya y está arriba, con los mismos
              nombres y el mismo orden que en su extensión: Never forget · Blacklist · Forget ·
              Deck ＋, y debajo again/hard/good/easy siempre a la vista, no solo cuando la
              palabra ya está en el mazo. Lo pidió zams (18 nov 2026) enseñando su tarjeta.

              Los cuatro de arriba y los cuatro de abajo salen hacia Jiten: los repasos por
              `srs/review` y las marcas por `srs/set-vocabulary-state`, con los estados que usa
              su propia extensión (`neverForget-add`, `blacklist-add`, `forget-add`,
              `mining-add`). En el modo del analizador de la app no cambia nada.
            */
            const popupJiten = modoAnalizador() === 'jiten';
            /*
              La misma tarjeta en los dos modos, pero que se note en cuál estás.

              zams (18 nov 2026): «adáptale el diseño del pop up de Jiten a ese modo, pero que
              sea más o menos parecido y que se distinga». Así que la forma es la misma —la
              botonera arriba, los cuatro grados debajo, la X— y lo que cambia es el nombre de
              los botones (los de Jiten en su idioma, los de Yoru en el tuyo), el estado
              (new/young/… frente a nueva/aprendiendo/…) y el color de acento: ámbar es Yoru,
              azul es Jiten.
            */
            const acento = popupJiten ? '#60a5fa' : colors.accent;
            const nombres = popupJiten
              ? { saber: 'Never forget', ignorar: 'Blacklist', olvidar: 'Forget', mazo: 'Deck ＋' }
              : es
                ? { saber: 'Ya la sé', ignorar: 'Ignorar', olvidar: 'Olvidar', mazo: '＋ Mazo' }
                : { saber: 'Known', ignorar: 'Ignore', olvidar: 'Forget', mazo: '＋ Deck' };
            const estadoJiten = popupJiten
              ? (isIgnored ? 'blacklisted' : isKnown ? 'mastered' : isLearning ? 'young' : 'new')
              : es
                ? (isIgnored ? 'ignorada' : isKnown ? 'sabida' : isLearning ? 'aprendiendo' : 'nueva')
                : (isIgnored ? 'ignored' : isKnown ? 'known' : isLearning ? 'learning' : 'new');
            const botonJiten = (activo: boolean, tinte: string): React.CSSProperties => ({
              flex: 1, minWidth: 0, padding: '6px 4px', borderRadius: '8px', cursor: 'pointer',
              fontSize: '0.7rem', fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
              background: activo ? `${tinte}26` : colors.cardBg,
              border: `1px solid ${activo ? `${tinte}99` : colors.border}`,
              color: activo ? tinte : colors.textMuted
            });
            // Los tintes de las notas están pensados para fondo oscuro; sobre papel claro o
            // sepia se quedaban en pastel ilegible, así que ahí se oscurecen hacia la tinta.
            const papelClaro = baseReaderTheme(readerSettings.theme || 'dark') !== 'dark';
            const botonGrado = (tinte: string, fondo: string): React.CSSProperties => ({
              flex: 1, padding: '5px 4px', borderRadius: '8px', cursor: 'pointer', fontSize: '0.72rem',
              fontWeight: 700, whiteSpace: 'nowrap',
              background: papelClaro ? `${tinte}24` : fondo,
              border: `1px solid ${tinte}${papelClaro ? '99' : '40'}`,
              color: papelClaro ? `color-mix(in srgb, ${tinte} 50%, ${colors.textMain})` : tinte
            });
            /** Jiten olvida la tarjeta y la palabra vuelve a estar sin ver, aquí y allí. */
            const olvidarPalabra = () => {
              db.saveSrsCard(selectedWord.basicForm, null);
              setSrsCard(null);
              syncJitenForget(selectedWord.basicForm, selectedWord.reading || selectedWord.surface || '');
              if (wordStatus !== 'new') onSetWordStatus(selectedWord.basicForm, 'new');
              showToast(
                popupJiten
                  ? (es ? 'Palabra olvidada en Jiten' : 'Word forgotten in Jiten')
                  : (es ? 'Tarjeta olvidada' : 'Card forgotten'),
                'success',
              );
            };
            const marcarConocida = () => {
              if (isKnown) {
                onSetWordStatus(selectedWord.basicForm, 'new');
                return;
              }
              onSetWordStatus(selectedWord.basicForm, 'known', {
                reading: selectedWord.reading || selectedWord.surface,
                meaning: dictEntry?.definitions?.slice(0, 3).map((d: any) => typeof d === 'string' ? d : (d.glossary || '')).join(' / ') || ''
              });
            };

            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: phone ? '6px' : '8px' }}>
                {phone && (
                  <div aria-hidden="true" style={{ width: '34px', height: '4px', borderRadius: '2px', background: colors.border || 'rgba(255,255,255,0.15)', alignSelf: 'center', marginTop: '-2px' }} />
                )}

                {/* La botonera, arriba del todo, y la X de cerrar */}
                {(
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                    <div style={{ display: 'flex', gap: '5px', alignItems: 'stretch' }}>
                      {/*
                        zams (25 nov 2026): al darle a «Never forget» el botón se pone blanco, no
                        verde. Sobre papel claro el blanco no se vería, así que ahí va en tinta oscura.
                      */}
                      <button type="button" onClick={marcarConocida} style={botonJiten(isKnown, papelClaro ? '#18181b' : '#ffffff')}>
                        {nombres.saber}
                      </button>
                      <button
                        type="button"
                        onClick={() => onSetWordStatus(selectedWord.basicForm, isIgnored ? 'new' : 'ignored')}
                        style={botonJiten(isIgnored, '#e4e4e7')}
                      >
                        {nombres.ignorar}
                      </button>
                      <button type="button" onClick={olvidarPalabra} style={botonJiten(false, '')}>
                        {nombres.olvidar}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeckSelectorWord(prev => prev ? null : selectedWord.basicForm)}
                        style={botonJiten(isLearning, acento)}
                      >
                        {nombres.mazo}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedWord(null)}
                        title={es ? 'Cerrar' : 'Close'}
                        aria-label={es ? 'Cerrar' : 'Close'}
                        style={{
                          width: '26px', height: '26px', flexShrink: 0, borderRadius: '8px', cursor: 'pointer',
                          background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.35)', color: '#f87171',
                          display: 'flex', alignItems: 'center', justifyContent: 'center', alignSelf: 'center'
                        }}
                      >
                        <X size={14} />
                      </button>
                    </div>
                    <div style={{ display: 'flex', gap: '5px' }}>
                      {([
                        [1, 'again', selectedSrsIntervals.again, '#f87171', 'rgba(239, 68, 68, 0.06)'],
                        [2, 'hard', selectedSrsIntervals.hard, '#fb923c', 'rgba(249, 115, 22, 0.06)'],
                        [3, 'good', selectedSrsIntervals.good, '#c084fc', 'rgba(168, 85, 247, 0.06)'],
                        [4, 'easy', selectedSrsIntervals.easy, '#4ade80', 'rgba(34, 197, 94, 0.06)']
                      ] as [number, string, string, string, string][]).map(([nota, nombre, cuando, tinte, fondo]) => (
                        <button
                          key={nombre}
                          type="button"
                          onClick={() => handleSrsReview(selectedWord.basicForm, nota, selectedSrsIntervals.repeats)}
                          style={botonGrado(tinte, fondo)}
                        >
                          {nombre} <span style={{ opacity: 0.55, fontSize: '0.6rem' }}>({cuando})</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Word, reading and audio */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: phone ? '1.35rem' : '1.75rem', fontWeight: 700, lineHeight: 1.05, color: colors.textMain }}>
                    {headword}
                  </span>
                  {headReading && headReading !== headword && (
                    <span style={{ fontSize: '0.88rem', color: colors.textMuted, lineHeight: 1.4 }}>{headReading}</span>
                  )}
                  {accent && <PitchAccentGraph compact reading={accent.reading || selectedWord.reading} position={accent.position} />}
                  <button
                    type="button"
                    onClick={playSelectedWordAudio}
                    style={{
                      marginLeft: 'auto', width: '30px', height: '30px', flexShrink: 0, borderRadius: '50%',
                      background: 'transparent', border: `1px solid ${colors.border || 'rgba(255,255,255,0.1)'}`,
                      color: colors.textMuted, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center'
                    }}
                    title={es ? 'Escuchar pronunciación' : 'Listen pronunciation'}
                    aria-label={es ? 'Escuchar pronunciación' : 'Listen pronunciation'}
                  >
                    <Volume2 size={16} />
                  </button>
                </div>

                {/* How common the word is */}
                {(
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <span
                      style={{
                        ...chip,
                        color: isKnown ? '#8fd19e' : isIgnored ? '#9ca3af' : isLearning ? acento : colors.textMuted,
                        borderColor: colors.border
                      }}
                    >
                      {estadoJiten}
                    </span>
                    {(showAllFreqs ? badges : badges.slice(0, 1)).map((badge, index) => (
                      <button
                        key={badge.dictionary}
                        type="button"
                        onClick={() => setShowAllFreqs(value => !value)}
                        title={`${badge.dictionary} ${badge.display}`}
                        style={{
                          ...chip,
                          cursor: badges.length > 1 ? 'pointer' : 'default',
                          ...(index === 0 ? { color: colors.accent, borderColor: `color-mix(in srgb, ${colors.accent} 35%, transparent)`, background: `color-mix(in srgb, ${colors.accent} 10%, transparent)` } : {})
                        }}
                      >
                        <span style={{ letterSpacing: '1px' }}>{'★'.repeat(badge.stars)}<span style={{ opacity: 0.3 }}>{'★'.repeat(5 - badge.stars)}</span></span>
                        {' '}{index === 0 ? `${badge.label} · ` : `${frequencyListName(badge.dictionary)} `}{badge.display}
                        {index === 0 && badges.length > 1 && !showAllFreqs && <span style={{ opacity: 0.6 }}> · +{badges.length - 1}</span>}
                      </button>
                    ))}
                  </div>
                )}

                {/*
                  La palabra estaba conjugada (上がって) y lo que se enseña es su forma de
                  diccionario (上がる). Se dice, para que no parezca que se buscó otra cosa.
                */}
                {!dictLoading && dictEntry?.desdeConjugada && !dictEntry?.isFallback && (
                  <p style={{ margin: 0, fontSize: '0.74rem', color: colors.textMuted }}>
                    {dictEntry.desdeConjugada.forma} → <span style={{ color: colors.textMain, fontWeight: 600 }}>{dictEntry.word}</span>
                    {dictEntry.desdeConjugada.cambios.length > 0 && (
                      <span style={{ opacity: 0.8 }}> · {(es ? dictEntry.desdeConjugada.cambios : dictEntry.desdeConjugada.cambios.map(nombreCambioEn)).join(' + ')}</span>
                    )}
                  </p>
                )}
                {/*
                  Aviso cuando las definiciones no están en el idioma de la app: ningún
                  diccionario en ese idioma tenía la palabra y ha contestado el de respaldo.
                */}
                {!dictLoading && dictEntry?.otroIdioma && !dictEntry?.isFallback && (
                  <p style={{ margin: 0, fontSize: '0.7rem', color: colors.textMuted, fontStyle: 'italic' }}>
                    {t(dictEntry.otroIdioma === 'en' ? 'defsEnIngles' : 'defsEnEspanol', lang)}
                  </p>
                )}
                {/* Sin el JMdict traducido instalado, se instala solo y la palabra vuelve a buscarse, ya en español. */}
                {!dictLoading && es && dictEntry?.otroIdioma === 'en' && !dictEntry?.isFallback && (
                  <InstalarTraduccion
                    color={colors.textMuted}
                    onInstalled={() => void lookupAlternative(dictEntry.word || headword, dictEntry.reading || '')}
                  />
                )}

                {/* Senses */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {dictLoading ? (
                    <p style={{ margin: 0, color: colors.textMuted, fontSize: '0.85rem' }}>{t('dictLoading', lang)}</p>
                  ) : senses.length === 0 ? (
                    <p style={{ margin: 0, color: colors.textMuted, fontSize: '0.82rem' }}>{t('dictNoDefinitions', lang)}</p>
                  ) : visibleSenses.map((def: any, idx: number) => {
                    // The "nothing found" entry from lookupWord is shown in the app's language.
                    const glossary = dictEntry.isFallback
                      ? t(mensajeSinDefinicion(dictEntry.fuente || 'ambos', !!dictEntry.sinConexion), lang)
                      : typeof def === 'string' ? def : (def?.glossary || '');
                    const dictionary = typeof def === 'string' ? '' : (def?.dictionary || '');
                    /*
                      El nombre del diccionario se enseña siempre en la primera acepción.

                      Antes solo salía cuando había acepciones de varios diccionarios
                      mezcladas. Desde que manda el primero que tiene la palabra eso ya no
                      pasa nunca, así que la etiqueta no salía jamás: con un diccionario de
                      respaldo debajo, una palabra podía aparecer de pronto en inglés sin
                      que nada dijera por qué. Ahora siempre se ve de dónde sale.
                    */
                    const showDictionary = !!dictionary && (idx === 0 || dictionary !== previousDictionary);
                    previousDictionary = dictionary;
                    const pos = typeof def === 'string' ? [] : (def?.partsOfSpeech || []);
                    return (
                      <React.Fragment key={idx}>
                        {showDictionary && (
                          <div style={{ fontSize: '0.66rem', color: colors.accent, opacity: 0.85, marginTop: idx > 0 ? '4px' : 0 }}>
                            {dictionary.replace(/\s*\[[^\]]*\]$/, '')}
                          </div>
                        )}
                        <div style={{ display: 'flex', gap: '8px', fontSize: phone ? '0.84rem' : '0.88rem', lineHeight: 1.35, color: colors.textMain }}>
                          {senses.length > 1 && <span style={{ color: colors.textMuted, fontSize: '0.72rem', minWidth: '12px', paddingTop: '2px' }}>{idx + 1}</span>}
                          <div style={{ minWidth: 0 }}>
                            <span dangerouslySetInnerHTML={{ __html: sanitizeDictionaryHtml(glossary) }} />
                            {pos.length > 0 && <span style={{ marginLeft: '6px', fontSize: '0.68rem', color: colors.textMuted, fontStyle: 'italic' }}>{pos.slice(0, 3).join(' ')}</span>}
                            {def?.note && <div style={{ fontSize: '0.74rem', color: colors.textMuted, marginTop: '1px' }}>{def.note}</div>}
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })}
                  {senses.length > senseLimit && (
                    <button
                      type="button"
                      onClick={() => setShowAllSenses(value => !value)}
                      style={{ alignSelf: 'flex-start', background: 'none', border: 'none', padding: 0, color: colors.accent, fontSize: '0.76rem', fontWeight: 600, cursor: 'pointer' }}
                    >
                      {showAllSenses ? (es ? 'Ver menos' : 'Show less') : (es ? `Ver más (${senses.length - senseLimit})` : `Show more (${senses.length - senseLimit})`)}
                    </button>
                  )}
                </div>

                {/* Other words written or read the same way */}
                {alternatives.length > 0 && (
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center', borderTop: `1px solid ${colors.border || 'rgba(255,255,255,0.08)'}`, paddingTop: '7px', fontSize: '0.74rem', color: colors.textMuted }}>
                    <span>{es ? 'También' : 'Also'}</span>
                    {alternatives.map((alt: any) => (
                      <button
                        key={`${alt.term}:${alt.reading}`}
                        type="button"
                        onClick={() => void lookupAlternative(alt.term, alt.reading)}
                        title={`${alt.term}【${alt.reading}】 ${alt.glossary}`}
                        style={{ background: colors.cardBg, border: 'none', borderRadius: '6px', padding: '2px 8px', color: colors.textMain, fontSize: '0.9rem', fontWeight: 600, cursor: 'pointer' }}
                      >
                        {alt.term === headword ? alt.reading : alt.term}
                      </button>
                    ))}
                  </div>
                )}

                {srsCard && (
                  <div style={{
                    fontSize: '0.68rem',
                    color: colors.textMuted,
                    background: colors.cardBg,
                    border: `1px solid ${colors.border}`,
                    borderRadius: '4px',
                    padding: '3px 6px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    marginTop: '2px'
                  }}>
                    <span>Intervalo: {srsCard.interval ?? srsCard.scheduled_days ?? 0}d</span>
                    <span>Ease: {(srsCard.ease ?? 2.5).toFixed(2)}</span>
                    <span>Reps: {srsCard.repetitions ?? srsCard.reps ?? 0}</span>
                  </div>
                )}

                    {deckSelectorWord === selectedWord.basicForm && (() => {
                      const srsData = db.getSrsData();
                      const deckNamesSet = new Set<string>();
                      
                      // ONLY user-created decks from _deck_ keys or card sources
                      Object.entries(srsData).forEach(([word, card]: [string, any]) => {
                        if (word.startsWith('_deck_')) {
                          const deckName = word.substring(6).trim();
                          if (deckName) deckNamesSet.add(deckName);
                        } else if (card && card.source && !word.startsWith('_')) {
                          const src = card.source.trim();
                          if (src) deckNamesSet.add(src);
                        }
                      });
                      
                      const allDecks = Array.from(deckNamesSet);
                      const currentCard = db.getSrsCard(selectedWord.basicForm);
                      const currentDeck = currentCard?.source || '';
                      
                      const handleCreateAndAssignDeck = (deckName: string) => {
                        const trimmed = deckName.trim();
                        if (!trimmed) return;
                        
                        // Register deck in srsData
                        const updatedSrs = db.getSrsData();
                        // Un mazo ya registrado conserva su fecha; uno nuevo (o borrado antes) la estrena.
                        if (!updatedSrs[`_deck_${trimmed}`]) {
                          db.saveSrsCard(`_deck_${trimmed}`, { createdAt: new Date().toISOString() });
                        }
                        
                        const wordData = {
                          reading: selectedWord.reading || selectedWord.surface,
                          sentence: selectedWord.sentenceText || selectedWord.surface || '',
                          source: trimmed
                        };
                        
                        // A word that is not being learned yet may still carry an old card (imported
                        // from Anki, marked known, or removed from a deck) with a due date weeks away.
                        // Mining it again must start a fresh card due now, or it never shows up today.
                        const nowIso = new Date().toISOString();
                        const existingCard = updatedSrs[selectedWord.basicForm];
                        const card = existingCard && isLearning ? existingCard : {
                          word: selectedWord.basicForm,
                          reading: wordData.reading,
                          sentence: wordData.sentence,
                          state: 0,
                          dueDate: nowIso,
                          due: nowIso
                        };
                        card.source = trimmed;
                        updatedSrs[selectedWord.basicForm] = card;

                        db.saveSrsData(updatedSrs);
                        setSrsCard(card);
                        onSetWordStatus(selectedWord.basicForm, 'learning', wordData);
                        setDeckSelectorWord(null);
                        setNewDeckInput('');
                        showToast(lang === 'es' ? `Añadida al mazo «${trimmed}»` : `Added to deck "${trimmed}"`, 'success');
                      };

                      const handleDeleteDeck = (e: React.MouseEvent, deckName: string) => {
                        e.stopPropagation();
                        // Con `saveSrsCardsBatch` queda apuntado que el mazo se borró, para que
                        // la sincronización no lo devuelva desde otro aparato.
                        const cambios: Record<string, any> = { [`_deck_${deckName}`]: null };
                        Object.entries(db.getSrsData()).forEach(([key, card]: [string, any]) => {
                          if (!key.startsWith('_deck_') && card && card.source === deckName) {
                            cambios[key] = { ...card, source: '' };
                          }
                        });
                        db.saveSrsCardsBatch(cambios);
                        if (currentDeck === deckName) {
                          setSrsCard(db.getSrsCard(selectedWord.basicForm));
                        }
                      };

                      return (
                        <div style={{
                          marginTop: '2px',
                          background: 'rgba(20, 20, 24, 0.98)',
                          backdropFilter: 'blur(12px)',
                          WebkitBackdropFilter: 'blur(12px)',
                          border: `1px solid ${colors.border}`,
                          borderRadius: '10px',
                          padding: '12px',
                          zIndex: 100,
                          
                          boxShadow: '0 12px 28px rgba(0, 0, 0, 0.6), 0 4px 10px rgba(0, 0, 0, 0.4)'
                        }}>
                          <div style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--text-muted)', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                            {lang === 'es' ? 'Añadir al mazo' : 'Add to deck'}
                          </div>
                          
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '160px', overflowY: 'auto', marginBottom: '8px' }}>
                            {allDecks.length === 0 ? (
                              <div style={{ fontSize: '0.72rem', color: colors.textMuted, padding: '6px 4px', fontStyle: 'italic' }}>
                                {lang === 'es' ? 'No hay mazos creados aún.' : 'No custom decks created yet.'}
                              </div>
                            ) : (
                              allDecks.map(deckName => {
                                const isSelected = isLearning && currentDeck === deckName;
                                return (
                                  <div
                                    key={deckName}
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'space-between',
                                      background: isSelected ? `color-mix(in srgb, ${colors.accent} 18%, transparent)` : colors.cardBg,
                                      border: isSelected ? `1px solid color-mix(in srgb, ${colors.accent} 45%, transparent)` : '1px solid transparent',
                                      borderRadius: '6px',
                                      padding: '5px 8px',
                                      transition: 'all 0.15s'
                                    }}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => handleCreateAndAssignDeck(deckName)}
                                      style={{
                                        background: 'transparent',
                                        border: 'none',
                                        color: isSelected ? colors.accent : colors.textMain,
                                        fontSize: '0.75rem',
                                        fontWeight: 700,
                                        cursor: 'pointer',
                                        textAlign: 'left',
                                        flex: 1,
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap'
                                      }}
                                    >
                                      {deckName}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => handleDeleteDeck(e, deckName)}
                                      title={lang === 'es' ? 'Eliminar mazo' : 'Delete deck'}
                                      style={{
                                        background: 'transparent',
                                        border: 'none',
                                        color: colors.textMuted,
                                        cursor: 'pointer',
                                        fontSize: '0.7rem',
                                        padding: '2px 4px',
                                        borderRadius: '3px'
                                      }}
                                      onMouseEnter={(e) => { e.currentTarget.style.color = '#ef4444'; }}
                                      onMouseLeave={(e) => { e.currentTarget.style.color = colors.textMuted; }}
                                    >
                                      ✕
                                    </button>
                                  </div>
                                );
                              })
                            )}
                          </div>

                          {/* Create new deck input row */}
                          <div style={{
                            display: 'flex',
                            gap: '4px',
                            borderTop: `1px solid ${colors.border}`,
                            paddingTop: '8px',
                            marginTop: '4px'
                          }}>
                            <input
                              type="text"
                              value={newDeckInput}
                              onChange={(e) => setNewDeckInput(e.target.value)}
                              onKeyDown={(e) => {
                                // Con un nombre de mazo en japonés, este Enter es el que confirma
                                // el candidato del IME: crearía el mazo con el texto a medias.
                                if (componiendoConIME(e)) return;
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleCreateAndAssignDeck(newDeckInput);
                                }
                              }}
                              placeholder={lang === 'es' ? 'Nuevo mazo...' : 'New deck...'}
                              style={{
                                flex: 1,
                                background: colors.cardBg,
                                border: `1px solid ${colors.border}`,
                                borderRadius: '5px',
                                padding: '4px 8px',
                                fontSize: '0.72rem',
                                color: '#fff',
                                outline: 'none'
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => handleCreateAndAssignDeck(newDeckInput)}
                              style={{
                                background: colors.accent,
                                border: 'none',
                                borderRadius: '5px',
                                padding: '4px 10px',
                                color: colors.bg,
                                fontSize: '0.75rem',
                                fontWeight: 700,
                                cursor: 'pointer'
                              }}
                            >
                              +
                            </button>
                          </div>
                          
                          {isLearning && (
                            <button
                              type="button"
                              onClick={() => {
                                // Drop the card too: otherwise it stays counted in its deck.
                                db.saveSrsCard(selectedWord.basicForm, null);
                                setSrsCard(null);
                                onSetWordStatus(selectedWord.basicForm, 'new');
                                setDeckSelectorWord(null);
                              }}
                              style={{
                                background: 'rgba(239, 68, 68, 0.08)',
                                border: '1px solid rgba(239, 68, 68, 0.2)',
                                borderRadius: '5px',
                                padding: '5px 8px',
                                fontSize: '0.72rem',
                                fontWeight: 700,
                                color: '#f87171',
                                cursor: 'pointer',
                                textAlign: 'center',
                                width: '100%',
                                marginTop: '8px',
                                transition: 'all 0.15s'
                              }}
                              onMouseEnter={(e) => {
                                e.currentTarget.style.background = 'rgba(239, 68, 68, 0.15)';
                              }}
                              onMouseLeave={(e) => {
                                e.currentTarget.style.background = 'rgba(239, 68, 68, 0.08)';
                              }}
                            >
                              {lang === 'es' ? 'Quitar del mazo' : 'Remove from deck'}
                            </button>
                          )}
                        </div>
                      );
                    })()}
              </div>
            );
          })()}
        </div>
      )}

      {/*
        Modo limpio: en vez de la barra de páginas, un contador. Caracteres
        leídos, total y porcentaje, encima de la barra del audio si la hay.
      */}
      {readerSettings.modoLimpio && currentProgress.totalChars > 0 && (
        <div
          className="reader-counter"
          style={{
            color: colors.textMain,
            bottom: `calc(${isAudiobookOpen || isReadAloudOpen ? Math.max(0, readAloudReach.current - 6) : 0}px + ${isAudiobookOpen || isReadAloudOpen ? '6px' : 'var(--yoru-safe-bottom, 0px) + 8px'})`,
          }}
        >
          {`${currentProgress.currChars} / ${currentProgress.totalChars} ${((currentProgress.currChars / currentProgress.totalChars) * 100).toFixed(2)}%`}
        </div>
      )}

      {/* Thin bottom progress line */}
      {readerSettings.showProgressLine && currentProgress.totalChars > 0 && (
        <div
          style={{
            position: 'fixed',
            bottom: 0,
            left: 0,
            height: '3px',
            width: `${Math.min(100, (currentProgress.currChars / currentProgress.totalChars) * 100)}%`,
            background: colors.accent,
            transition: 'width 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
            zIndex: 10000,
          }}
        />
      )}
    </div>
  );
}
