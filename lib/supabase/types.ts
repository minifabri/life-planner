import type { ShareInfo } from "../sharing/shares";
/** Righe delle tabelle usate dal client (vedi supabase/migrations). */

import type { LessonDetails } from "../imayoga/map";

export type Attention = "low" | "medium" | "high";
export type TaskStatus = "open" | "done" | "dismissed";

export type Profile = {
  owner_id: string;
  display_name: string | null;
  timezone: string;
  theme: "dark" | "light";
  evening_review_time: string;
  /** Città per il meteo del Guardaroba: nome da mostrare e coordinate. Tutte e tre o nessuna. */
  weather_city: string | null;
  weather_lat: number | null;
  weather_lon: number | null;
  /** Tour guidati già visti o saltati (lib/tour/tour.ts). */
  tours_seen: string[];
  /** Finestra oraria della Settimana su desktop: prima e ultima ora mostrate (7 e 22 di default). */
  week_start_hour: number;
  week_end_hour: number;
} & NotificationPrefs;

/** Preferenze delle notifiche (technical-design.md, 7.2). Gli orari sono "HH:mm:ss". */
export type NotificationPrefs = {
  morning_overview_time: string;
  quiet_start: string;
  quiet_end: string;
  meal_prep_reminder_time: string;
  notify_medium: boolean;
  notify_high: boolean;
  /** Le notifiche di attenzione alta arrivano anche nella fascia di silenzio. */
  quiet_allow_high: boolean;
  notify_meal_prep: boolean;
  notify_morning: boolean;
  notify_evening: boolean;
  /** Medicine (D74): orari fissi della mattina e della sera, e le notifiche. */
  medicine_morning_time: string;
  medicine_evening_time: string;
  notify_medicines: boolean;
};

export type Area = {
  id: string;
  name: string;
  color_dark: string;
  color_light: string;
  sort_order: number;
  archived_at: string | null;
};

export type Task = {
  id: string;
  /** Chi l'ha creata. Manca solo sulle righe create offline e non ancora inviate (che sono mie). */
  owner_id?: string;
  title: string;
  notes: string | null;
  date: string | null;
  time: string | null;
  duration_min: number | null;
  due_date: string | null;
  window_start: string | null;
  attention: Attention;
  /** Promemoria: una notifica all'orario (al mattino se manca), qualunque sia l'attenzione. Vale solo con una data. */
  remind: boolean;
  area_id: string | null;
  status: TaskStatus;
  completed_at: string | null;
  original_date: string | null;
  recurrence_id: string | null;
  source: "manual" | "recurrence" | "template" | "meal" | "lesson" | "shopping" | "laundry" | "return";
  meal_plan_id: string | null;
  /** Lezione di imayoga da preparare (`source = 'lesson'`). */
  event_id: string | null;
  /** Articolo urgente della Spesa da comprare (`source = 'shopping'`). */
  shopping_item_id: string | null;
  /** Lavatrice di un gruppo del guardaroba (`source = 'laundry'`, D69). */
  laundry_group: WashGroup | null;
  /** Riservata: il contenuto si vede solo a Log sbloccato e non resta sul dispositivo (lib/private/items.ts). */
  is_private: boolean;
  /** Chi l'ha completata (D77): con le attività condivise può essere un'altra persona. */
  completed_by?: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
} & ShareInfo;

export type DayMarkKind = "office" | "travel";

/** Segno di un giorno: "in ufficio", "in viaggio". Un giorno può averne più di uno. */
export type DayMark = {
  id: string;
  date: string;
  kind: DayMarkKind;
  /**
   * Solo nelle viste, mai salvato: il viaggio che il calendario dice per quel giorno (D72), con i titoli
   * degli eventi da cui si ricava. Un segno con `auto` e id che inizia con "auto:" non è una riga di `day_marks`.
   */
  auto?: string[];
};

export type WorkoutStatus = "planned" | "done" | "skipped";

/** Allenamento: si pianifica e si completa, ma se salta non resta indietro. */
export type Workout = {
  id: string;
  /** Disciplina, testo libero: "Corsa", "Forza". */
  activity: string;
  date: string;
  time: string | null;
  duration_min: number | null;
  notes: string | null;
  status: WorkoutStatus;
  completed_at: string | null;
  distance_m: number | null;
  energy_kcal: number | null;
  avg_hr: number | null;
  source: "app" | "health";
  /** Identificativo dell'allenamento in Salute di Apple: evita i duplicati. */
  health_id: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * Tipo di evento. Spedizioni (dal pacchetto nel titolo) e compleanni si mostrano in modo discreto;
 * appuntamenti, viaggi, soggiorni, biglietti, prenotazioni e scadenze si riconoscono dal titolo (D72).
 */
export type EventKind = "event" | "shipment" | "birthday" | "appointment" | "travel" | "stay" | "ticket" | "reservation" | "deadline";

/** Campi di un evento esterno che si possono cambiare nell'app (D81). */
export type OverrideField = "title" | "notes" | "location" | "time" | "area" | "attention";

/** Riga di `event_overrides`: solo i campi in `changed` contano, gli altri sono ignorati anche se pieni. */
export type EventOverride = {
  id: string;
  event_id: string;
  changed: OverrideField[];
  title: string | null;
  notes: string | null;
  location: string | null;
  start_at: string | null;
  end_at: string | null;
  area_id: string | null;
  attention: Attention | null;
  base_etag: string | null;
  /** Quando è stata fatta la modifica: conta come ultima modifica dell'evento (le notifiche in ritardo si scartano). */
  updated_at?: string | null;
  /** Nascosto nell'app: è diventato un'attività o un promemoria (D84). Su Google o sull'iPhone resta. */
  hidden?: boolean;
};

/** Il segno che un evento è stato modificato nell'app: com'era in origine e se la fonte è cambiata dopo. */
export type AppliedOverride = {
  changed: OverrideField[];
  original: Pick<EventRow, "title" | "notes" | "location" | "start_at" | "end_at" | "area_id" | "attention">;
  /** L'evento originale è cambiato dopo la modifica: l'app chiede cosa tenere (D70). */
  stale: boolean;
};

export type EventRow = {
  id: string;
  /** Chi l'ha creato. Manca solo sulle righe create offline e non ancora inviate (che sono mie). */
  owner_id?: string;
  title: string;
  notes: string | null;
  location: string | null;
  start_at: string | null;
  end_at: string | null;
  all_day: boolean;
  start_date: string | null;
  end_date: string | null;
  tz: string;
  rrule: string | null;
  area_id: string | null;
  attention: Attention;
  source: "app" | "gcal" | "icloud" | "imayoga";
  kind: EventKind;
  gcal_calendar_id: string | null;
  gcal_event_id: string | null;
  gcal_etag: string | null;
  icloud_calendar_id: string | null;
  icloud_href: string | null;
  icloud_etag: string | null;
  /** Posti e prenotati di una lezione di imayoga. */
  lesson: LessonDetails | null;
  /** Riservato: il contenuto si vede solo a Log sbloccato e non resta sul dispositivo. Solo per `source = 'app'`. */
  is_private: boolean;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  /** Modifiche locali applicate a un evento di Google o iCloud (D81). */
  override?: AppliedOverride | null;
} & ShareInfo;

/** Spostamento di una singola occorrenza di una serie di Google o iCloud, fatto nell'app (D81). */
export type OccurrenceOverride = {
  id: string;
  event_id: string;
  original_start: string;
  new_start_at: string;
  new_end_at: string | null;
  base_etag: string | null;
  updated_at?: string | null;
  /** Occorrenza nascosta nell'app: è diventata un'attività o un promemoria (D84). */
  hidden?: boolean;
};

export type EventException = {
  id: string;
  event_id: string;
  original_start: string;
  cancelled: boolean;
  new_start_at: string | null;
  new_end_at: string | null;
};

/** Dati dell'attività da generare a ogni occorrenza. */
export type RecurrenceTemplate = {
  title: string;
  notes: string | null;
  time: string | null;
  duration_min: number | null;
  area_id: string | null;
  attention: Attention;
  /** Assente nelle ricorrenze nate prima del promemoria. */
  remind?: boolean;
  /** Data della prima attività: le occorrenze generate partono dal giorno dopo. */
  start_date: string;
};

export type Recurrence = {
  id: string;
  kind: "fixed" | "after_completion";
  rrule: string | null;
  interval_days: number | null;
  template: RecurrenceTemplate;
  active: boolean;
  until: string | null;
};

export type LogCategory = {
  id: string;
  name: string;
  color: string;
  is_sensitive: boolean;
  track_last: boolean;
  keywords: string[];
  sort_order: number;
};

export type List = {
  id: string;
  kind: "shopping" | "wishlist" | "movies";
  name: string;
  /** Sottolista della Spesa o dei Film (D77, D78): la lista principale a cui appartiene. */
  parent_id?: string | null;
  /** Chi la possiede: con le sottoliste condivise può essere un amico. */
  owner_id?: string;
};

export type ShoppingItem = {
  id: string;
  /** Di chi possiede la lista (D77). Manca solo sulle righe create offline e non ancora inviate. */
  owner_id?: string;
  /** Chi l'ha aggiunto: in una sottolista condivisa può essere un amico. */
  created_by?: string | null;
  list_id: string;
  name: string;
  quantity: string | null;
  department: string | null;
  checked: boolean;
  checked_at: string | null;
  /** Finito: l'articolo comprato non è più in casa (Pasti → In casa). */
  finished_at: string | null;
  /** Urgente: c'è un'attività "Comprare …" da completare entro due giorni (`task_id`, finché è collegata). */
  urgent: boolean;
  task_id: string | null;
  deleted_at: string | null;
  created_at: string;
};

export type ProductMemory = {
  id: string;
  display_name: string;
  department: string | null;
  use_count: number;
  last_used_at: string | null;
};

export type IcloudAccount = {
  owner_id: string;
  apple_id: string;
  home_url: string | null;
  last_synced_at: string | null;
  last_error: string | null;
};

export type ImayogaAccount = {
  owner_id: string;
  last_synced_at: string | null;
  last_error: string | null;
};

/** Collegamento con Salute di Apple: esiste finché il token personale è valido. */
export type HealthLink = {
  owner_id: string;
  created_at: string;
  last_received_at: string | null;
};

/** Collegamento del GPT personalizzato: del token resta solo l'impronta, sul server. */
export type ChatgptLink = {
  owner_id: string;
  created_at: string;
  last_used_at: string | null;
};

/** Un calendario Google letto dal suo indirizzo segreto iCal (l'indirizzo resta sul server). */
export type GcalCalendar = {
  id: string;
  gcal_calendar_id: string;
  summary: string | null;
  last_synced_at: string | null;
  last_error: string | null;
};

export type IcloudCalendar = {
  id: string;
  url: string;
  name: string;
  color: string | null;
  selected: boolean;
  ctag: string | null;
  last_synced_at: string | null;
};

/** I quattro pasti, più "extra": ciò che si mangia fuori pasto o in accompagnamento, una riga per giorno. */
export type MealSlot = "breakfast" | "lunch" | "snack" | "dinner" | "extra";
export type PrepMode = "ready" | "to_prep";

export type MealPlan = {
  id: string;
  date: string;
  slot: MealSlot;
  name: string;
  prep_mode: PrepMode;
  /** Mangiato fuori: il nome può essere vuoto, e allora il pasto non conta nei nutrienti. */
  eaten_out: boolean;
  /** Condimenti ("olio, limone"): contano nei nutrienti e negli ingredienti, ma non stanno nel nome del piatto. Vuoto se non ci sono. */
  condiments: string;
  prepared: boolean;
  prepared_at: string | null;
  /** Attività "Preparare … di domani" collegata, se esiste ancora. */
  reminder_task_id: string | null;
};

export type Nutrient = "protein" | "carbs" | "fat" | "fiber";

/** Un pasto ricorrente imparato dall'uso, per i suggerimenti. */
export type MealMemory = {
  id: string;
  slot: MealSlot;
  name_normalized: string;
  display_name: string;
  default_prep_mode: PrepMode;
  use_count: number;
  last_used_at: string | null;
  /** Nutrienti scelti a mano; `null` = riconosciuti dal nome. */
  nutrients: Nutrient[] | null;
  /** "Non proporre": escluso dalle Idee di questo momento. */
  hidden_at: string | null;
  /** "Meno spesso": escluso dalle Idee di questo momento fino a questo giorno compreso. */
  snoozed_until: string | null;
};

export type LogEntry = {
  id: string;
  category_id: string | null;
  title: string;
  notes: string | null;
  date: string;
  time: string | null;
  tags: string[];
  is_sensitive: boolean;
  deleted_at: string | null;
  created_at: string;
};

/** Ciò che si vede di una registrazione riservata a Log bloccato: solo che esiste, e in che giorno. */
export type LogStub = { id: string; date: string };

/** `arrived`, `returning`, `returned`: pacchi arrivati (D71), vedi lib/wishlist/shipments.ts. */
export type WishlistStatus = "wanted" | "bought" | "discarded" | "arrived" | "returning" | "returned";

export type WishlistItem = {
  id: string;
  list_id: string;
  name: string;
  brand: string | null;
  category: string | null;
  url: string | null;
  price_amount: number | null;
  price_currency: string | null;
  price_is_estimate: boolean;
  image_url: string | null;
  notes: string | null;
  interest: 1 | 2 | 3;
  status: WishlistStatus;
  source: "manual" | "link" | "chatgpt";
  /** Tipo di capo, se l'articolo è abbigliamento: abilita il confronto con il guardaroba. */
  garment: WardrobeCategory | null;
  colors: string[];
  styles: string[];
  /** Spedizione (evento 📦) da cui l'articolo è arrivato, e in che giorno. */
  shipment_event_id: string | null;
  arrived_on: string | null;
  /** Da restituire: entro quando, e l'attività che lo ricorda. */
  return_by: string | null;
  return_task_id: string | null;
  metadata_fetched_at: string | null;
  deleted_at: string | null;
  created_at: string;
};

export type WardrobeCategory = "top" | "bottom" | "dress" | "outerwear" | "shoes" | "accessory" | "bag" | "other";
export type WardrobeStatus = "clean" | "worn" | "to_wash";

/** Gruppo di lavaggio (D69): scuri, chiari, colorati, delicati. */
export type WashGroup = "dark" | "light" | "colored" | "delicate";

/** Una lavatrice fatta: quali capi sono tornati puliti, e da quale attività (se c'era). */
/** Risposta a una domanda dell'app (D70), salvata sul server: vale su tutti i dispositivi. */
export type QuestionAnswer = {
  id: string;
  key: string;
  answer: string;
  created_at: string;
};

export type MedicineKind = "medicine" | "supplement";
export type MedicineSlot = "morning" | "evening";
export type MedicineSchedule = "daily" | "weekdays" | "cycle";
/** Unità del ciclo: giorni (es. 15 sì, 15 no) o settimane. */
export type MedicineCycleUnit = "day" | "week";

/** Una medicina o un integratore (D74). */
export type Medicine = {
  id: string;
  name: string;
  kind: MedicineKind;
  morning: boolean;
  evening: boolean;
  schedule: MedicineSchedule;
  /** Con `schedule = "weekdays"`: 1 = lunedì … 7 = domenica. */
  weekdays: number[];
  /** Con `schedule = "cycle"`: periodi sì e periodi no, dalla data di inizio, nell'unità di `cycle_unit`. */
  cycle_on: number | null;
  cycle_off: number | null;
  cycle_unit: MedicineCycleUnit;
  start_date: string;
  end_date: string | null;
  created_at: string;
  updated_at: string;
};

export type MedicineDoseStatus = "taken" | "skipped" | "snoozed";

/** La risposta per una medicina, un giorno e un momento. Senza riga: nessuna risposta. */
export type MedicineDose = {
  id: string;
  medicine_id: string;
  day: string;
  slot: MedicineSlot;
  status: MedicineDoseStatus;
  /** Con "ricordamelo": quando chiedere di nuovo. */
  remind_at: string | null;
  created_at: string;
  updated_at: string;
};

export type LaundryLoad = {
  id: string;
  wash_group: WashGroup | null;
  washed_on: string;
  item_ids: string[];
  task_id: string | null;
  created_at: string;
};

export type WardrobeItem = {
  id: string;
  name: string | null;
  image_path: string | null;
  thumb_path: string | null;
  /** Immagine esterna (es. da un articolo della wishlist), finché non c'è una foto propria. */
  image_url: string | null;
  category: WardrobeCategory;
  subcategory: string | null;
  colors: string[];
  seasons: string[];
  styles: string[];
  occasions: string[];
  material: string | null;
  brand: string | null;
  /** Leggerezza (1) → pesantezza (5): indicativo, non un vincolo rigido. */
  warmth: 1 | 2 | 3 | 4 | 5 | null;
  layerable: boolean;
  status: WardrobeStatus;
  /** Gruppo di lavaggio scelto a mano; vuoto = ricavato da colori e materiale (lib/wardrobe/laundry.ts). */
  wash_group: WashGroup | null;
  favorite: boolean;
  notes: string | null;
  /** L'articolo della wishlist da cui nasce il capo, se c'è. */
  wishlist_item_id: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
};

export type Outfit = {
  id: string;
  name: string | null;
  /** Id dei capi (`wardrobe_items`): riferimenti, mai copie delle immagini. */
  item_ids: string[];
  styles: string[];
  occasions: string[];
  seasons: string[];
  favorite: boolean;
  notes: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
};

/** Un utilizzo effettivo (non una pianificazione): i capi indossati in un giorno. */
export type WardrobeWear = {
  id: string;
  worn_on: string;
  outfit_id: string | null;
  item_ids: string[];
  created_at: string;
};

/** Outfit pianificato per un giorno (non un utilizzo, non un evento del calendario). */
export type OutfitPlan = {
  id: string;
  date: string;
  event_id: string | null;
  /** Titolo dell'evento al momento della scelta, oppure un'occasione scritta a mano. */
  label: string | null;
  outfit_id: string | null;
  /** I capi fissati al momento della pianificazione: valgono se l'outfit salvato non c'è (più). */
  item_ids: string[];
  created_at: string;
};

/** Giudizio esplicito su una combinazione di capi (non si deduce mai da ciò che non viene scelto). */
export type OutfitFeedback = {
  id: string;
  item_ids: string[];
  /** Gli id ordinati e uniti da "|": la stessa combinazione ha sempre la stessa firma. */
  signature: string;
  verdict: "like" | "dislike";
  created_at: string;
};

/** Profilo di stile usato dai suggerimenti: orientamenti, non divieti. */
export type WardrobeStyle = {
  liked_styles: string[];
  liked_colors: string[];
  /** Parole cercate in nome, sottocategoria, materiale e note dei capi (es. "con lacci"). */
  avoid: string[];
  /** Pesi dei fattori del motore, se diversi da quelli predefiniti. */
  weights: Partial<Record<string, number>> | null;
};

/** Una voce di un template: il giorno è la distanza dalla data di partenza. */
export type TemplateItem = {
  title: string;
  day_offset: number;
  /** "HH:mm", se l'attività ha un orario. */
  time: string | null;
  duration_min: number | null;
  area_id: string | null;
  attention: Attention;
};

export type Template = {
  id: string;
  name: string;
  items: TemplateItem[];
};

export type MovieStatus = "to_watch" | "watched";

/** Un film in una lista (D78). Senza `tmdb_id` è stato scritto a mano. */
export type Movie = {
  id: string;
  /** Di chi possiede la lista. Manca solo sulle righe create offline e non ancora inviate. */
  owner_id?: string;
  /** Chi l'ha aggiunto: in una lista condivisa può essere un amico. */
  created_by?: string | null;
  /** Chi l'ha segnato come visto. */
  watched_by?: string | null;
  list_id: string;
  tmdb_id: number | null;
  title: string;
  original_title: string | null;
  year: number | null;
  /** Percorso della locandina su TMDB, per esempio "/abc.jpg". */
  poster_path: string | null;
  overview: string | null;
  runtime_min: number | null;
  genres: string[];
  status: MovieStatus;
  /** Giorno in cui è stato visto (YYYY-MM-DD), solo se `status = "watched"`. */
  watched_at: string | null;
  /** Voto da 1 a 10 a passi di 0,5, solo per un film visto; null = nessun voto. */
  rating: number | null;
  /** Cosa è piaciuto (chiavi di `LIKES`), solo per un film visto. */
  liked: string[];
  /** La «Serata film» in calendario. */
  event_id: string | null;
  /** Da vedere al cinema (D79). */
  cinema: boolean;
  /** Entro quando vederlo (YYYY-MM-DD); null = nessuna scadenza. */
  cinema_until: string | null;
  /** La scadenza è una stima (uscita + 5 settimane), non scelta a mano. */
  cinema_estimate: boolean;
  /** Uscita in sala da TMDB (YYYY-MM-DD). */
  release_date: string | null;
  created_at: string;
  updated_at: string;
};
