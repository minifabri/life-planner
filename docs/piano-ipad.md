# Life Planner — Piano di ottimizzazione per iPad Air 11"

Stato: [PROPOSTA] del 18/12/2026, da confermare con Bibi prima dell'implementazione.
Dispositivo di riferimento: iPad Air 11" — 820 px CSS in verticale, 1180 px in orizzontale. Deve funzionare anche in Split View e Stage Manager.

## Situazione attuale
- `components/shell/app-shell.tsx`: barra laterale da `md`, barra in basso sotto `md`.
- Nessuna classe `lg:`/`xl:` in `app/` e `components/`: su iPad il contenuto resta impaginato come su telefono.

## Comune
- [PROPOSTA] Livello «tablet» basato sulla larghezza della finestra, non sul dispositivo.
- [PROPOSTA] Aree toccabili di almeno 44 px; nessun controllo solo con l'hover.

## Interventi
- [PROPOSTA] Viste a due pannelli: elenco a sinistra, dettaglio a destra al posto dei fogli che salgono dal basso (`components/ui/sheet.tsx` diventa pannello laterale su tablet).
- [PROPOSTA] Oggi: vista del giorno affiancata al calendario.
- [PROPOSTA] Pasti: settimana in griglia (`components/meals/week-view.tsx`).
- [PROPOSTA] Spesa e liste: più colonne per sottoliste.
- Quick Capture: Scribble di iPadOS funziona già nei campi di testo; verificare solo che il parser della cattura gestisca bene il testo inserito a mano.

## Verifica
- Test su viewport 820×1180 e 1180×820 e in Split View; prova reale su iPad.
- Le regole di `CLAUDE.md` restano valide (es. D70 «chiedere, non decidere»).
