# Contenuti degli agenti da mostrare nella UI

## Obiettivo della test run

Abbiamo scelto la startup e abbiamo i suoi dati. Vogliamo **una copia della tabella qui sotto, compilata con ciò che gli agenti restituiscono davvero quando girano su quella startup**. Chi progetta la UI potrà così decidere dove e come mostrare nomi, importi, date, stati, frasi e fonti reali.

La test run parte dai dati della startup scelta. Per le righe che descrivono un evento, usiamo il risultato effettivamente osservato durante la prova. Per le attività già eseguite, possiamo riportare l'output salvato indicando che arriva dalla cache. Se un agente non restituisce risultati o uno scenario non viene provato, scrivere rispettivamente **«Nessun risultato»** o **«Scenario non eseguito»**. Per un singolo campo assente, usare **«Dato non disponibile»**.

## Cosa sostiene un killer

Per *killer* intendiamo una causa che lo Scout associa al fallimento o allo stallo di un **twin**, cioè un'azienda precedente simile alla nostra startup. La *citazione a supporto* è il passaggio della fonte che parla di quella causa. Per esempio, per **«Difficoltà a trovare clienti»**, può essere il passaggio di un post-mortem in cui il founder del twin racconta che il team non è riuscito a trovare un canale efficace di acquisizione.

Nell'output, `killer.explanation` è la sintesi dello Scout, `killer.evidence[].quote` è il passaggio riportato e `killer.evidence[].url` è la fonte. Il backend controlla che il passaggio compaia nel testo recuperato. In UI lo usiamo per far leggere all'utente su cosa si basa la sintesi. Per *Why now*, invece, si riportano separatamente l'evidenza del **prima** (`then.evidence`) e quella dell'**oggi** (`now.evidence`). Se ne manca una, lo stato è **«Evidenza insufficiente»**. [Logica dello Scout](../server/src/agents/scout.ts) · [Verifica delle citazioni](../server/src/domain/evidence.ts)

## Tabella di riferimento

| Agente | Da mostrare subito | Da aprire per approfondire |
|---|---|---|
| **Scout** | **Twin** — nome, stato e perché è simile. **Killer** — causa principale emersa per ciascun twin fallito o che ha cambiato direzione. **Why now** — se la causa è sparita, si è attenuata, è ancora presente o resta incerta, con una frase su cosa è cambiato. | Citazione e link per il killer. Per *Why now*, una citazione del prima e una dell'oggi, con date se disponibili. Storico di posizionamento e prezzi se utile a spiegare il cambiamento. |
| **Curves & Compare** | Al nostro mese N, com'era il twin? Mostrare il mese effettivo dello snapshot, il prezzo e la dimensione del team quando disponibili. | Snapshot e fonte. Il mese zero del twin è la prima cattura del sito, il nostro è il primo mese con ricavi. `closestTwin` indica il twin più vicino **per prezzo**. Lo scarto percentuale richiede valute confrontabili. |
| **Backtester** | Azienda e data del replay, rischio stimato allora ed esito osservato dopo. Con `correct: null`, usare **«Caso non valutabile»**. | Fonte dell'esito e una limitazione rilevante del replay. |
| **Launcher** | Posizionamento. Per ogni piano, nome, prezzo, periodicità, cosa include e stato **«Proposto»** o **«Pubblicato»**. Link al checkout per i piani pubblicati che lo hanno. | Una frase sul perché del prezzo e il riferimento al twin o concorrente da cui deriva. |
| **Watcher** | MRR verificato da CREEM, abbonamenti attivi e importo dell'ultima vendita osservata durante la prova. | Storico mensile dei ricavi, crescita e churn quando disponibili. Distinguere lo storico dei ricavi dal valore corrente dell'MRR. |
| **Matchmaker e ticket** | Perché la startup soddisfa la tesi, con la soglia più significativa e il valore osservato. Sul ticket, mostrare mittente, stato, scadenza mentre è in attesa, tariffa utilizzata e azione per il destinatario. | Criteri della tesi e storico del ticket. Per gli stati finali, usare formule come **«Rifiutato · tariffa utilizzata»** e **«Nessuna risposta · tariffa restituita»**. |
| **Wallet e Agent Desk** | Ticket ancora disponibili nella quota del mese, rinnovo della quota, ticket guadagnati dal founder e saldo crediti. Prima dell'invio, indicare quale risorsa verrà usata. | Piano, tariffe e acquisti. Per l'Agent API, costo di 1 credito per ricerca nella vista investitore. |
| **Dealmaker** | Capitale promesso o ricezione confermata dal founder, quota dei ricavi e progresso verso il tetto di rimborso. L'investitore vede la propria posizione. Dare rilievo a uno split mancante. | Termini completi e ripartizione. Etichettare payout e rimborso come **stimati**. |
| **Killer Watch** | Rischio a cui è collegata la notizia, titolo e data. Mostrare il risultato come **segnale da valutare**. | Sintesi e fonte. Il verdetto di *Why now* mantiene la propria evidenza. |
| **Market Intelligence** | Chi ha finanziato i nostri twin, con nome del fondo e twin finanziati. Per i deal del fondo, sintesi dei settori effettivi con numeratore e denominatore del campione. | Deal recenti, round, date e fonti. Mostrare **«Invita»** quando il fondo ha un profilo sulla piattaforma e la coppia è idonea. |
| **Fund Watch** | Nome del fondo e motivo per cui è rilevante per il settore. Dimensione se riportata dalla fonte. | Annuncio, citazione e data di rilevamento. |
| **Conductor e narrazione** | Risposta o cambiamento appena avvenuto, in una frase breve con sottotitoli. | Fonti dietro le affermazioni. Per gli eventi, usare le stesse etichette della UI, per esempio **«Payout stimato»**. |

Per la prima lettura, dare priorità a cinque domande. Chi ci ha provato prima? Cosa è cambiato? Che trazione abbiamo? Quale investitore è in linea? A che punto è il deal?

## Copia da compilare con gli output reali

**Startup e data della prova** — …

**Ruoli e scenari provati** — …

| Agente | Da mostrare subito, con i valori effettivi | Da aprire per approfondire, con evidenze o riferimenti all'output |
|---|---|---|
| Scout | … | … |
| Curves & Compare | … | … |
| Backtester | … | … |
| Launcher | … | … |
| Watcher | … | … |
| Matchmaker e ticket | … | … |
| Wallet e Agent Desk | … | … |
| Dealmaker | … | … |
| Killer Watch | … | … |
| Market Intelligence | … | … |
| Fund Watch | … | … |
| Conductor e narrazione | … | … |

Per compilare la copia, trasformare i campi in testo leggibile senza perdere importi, unità, date o stati. Quando serve, aggiungere il link alla fonte o indicare l'endpoint o l'evento da cui arriva il dato. Per il ticket, annotare quale ruolo vede il dato. Il destinatario di un invito del founder vede subito il nome della startup. La ricerca privata si sblocca al match.

[Inventario degli output per agente](agent-outputs.md) · [Contratto API e stati aggiornati dei ticket](../API_CONTRACT.md)
