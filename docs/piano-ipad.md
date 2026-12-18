# Life Planner — Piano di ottimizzazione per iPad Air 11"

Stato: piano del 18/12/2026. Blocco 1 [APPROVATO] da Bibi il 18/12/2026 e fatto; gli altri punti restano [PROPOSTA].
Dispositivo di riferimento: iPad Air 11" — 820 px CSS in verticale, 1180 px in orizzontale. Deve funzionare anche in Split View e Stage Manager.

## Situazione attuale
- `components/shell/app-shell.tsx`: barra laterale da `md`, barra in basso sotto `md`.
- Nessuna classe `lg:`/`xl:` in `app/` e `components/`: su iPad il contenuto resta impaginato come su telefono.

## Comune
- [PROPOSTA] Livello «tablet» basato sulla larghezza della finestra, non sul dispositivo.
- [PROPOSTA] Aree toccabili di almeno 44 px; nessun controllo solo con l'hover.

## Interventi
- [APPROVATO] **Fatto (blocco 1)** — Viste a due pannelli: da `lg` (≥ 1024 px, iPad 11" in orizzontale e desktop) `Sheet` (`components/ui/sheet.tsx`) diventa un pannello laterale destro largo `--side-panel-w` (400 px) e il contenuto (`.app-main`) si sposta a sinistra, così elenco e dettaglio restano visibili insieme. Sotto `lg` (telefono, iPad in verticale, Split View) nulla cambia: foglio dal basso / finestra centrata. Il pannello resta modale: toccare a sinistra lo chiude, per aprire un altro elemento serve un secondo tocco. Esclusi per ora Quick Capture e ricerca (restano finestre centrate).
- [APPROVATO] **Fatto (blocco 1)** — Oggi, Liste, Allenamenti e Log si allargano da `lg` (`max-w-4xl` invece di `max-w-3xl`).
- [PROPOSTA] Oggi: vista del giorno affiancata al calendario.
- [PROPOSTA] Pasti: settimana in griglia (`components/meals/week-view.tsx`).
- [PROPOSTA] Spesa e liste: più colonne per sottoliste.
- Quick Capture: Scribble di iPadOS funziona già nei campi di testo; verificare solo che il parser della cattura gestisca bene il testo inserito a mano.

## Verifica
- Test su viewport 820×1180 e 1180×820 e in Split View; prova reale su iPad.
- Le regole di `CLAUDE.md` restano valide (es. D70 «chiedere, non decidere»).
