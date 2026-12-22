-- Database del sito (Cloudflare D1, da creare con --jurisdiction=eu: dopo non si può più cambiare).
CREATE TABLE IF NOT EXISTS utenti (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, creato INTEGER NOT NULL, ultimo INTEGER NOT NULL,
  notizie INTEGER NOT NULL DEFAULT 0, notizie_quando INTEGER,       -- consenso alla newsletter: separato, mai preselezionato
  dati TEXT, versione INTEGER NOT NULL DEFAULT 0 );                 -- profilo, look e capi salvati, gusti (JSON scritto dall'app)
CREATE TABLE IF NOT EXISTS codici ( email TEXT PRIMARY KEY, hash TEXT NOT NULL, scade INTEGER NOT NULL, inviato INTEGER NOT NULL, tentativi INTEGER NOT NULL DEFAULT 0 );
CREATE TABLE IF NOT EXISTS sessioni ( hash TEXT PRIMARY KEY, utente TEXT NOT NULL, scade INTEGER NOT NULL );
CREATE INDEX IF NOT EXISTS sessioni_utente ON sessioni (utente);
CREATE TABLE IF NOT EXISTS avatari ( file TEXT PRIMARY KEY, utente TEXT NOT NULL, creato INTEGER NOT NULL );   -- di chi è ogni avatar conservato
CREATE INDEX IF NOT EXISTS avatari_utente ON avatari (utente);
CREATE TABLE IF NOT EXISTS contatori ( chiave TEXT PRIMARY KEY, n INTEGER NOT NULL, scade INTEGER NOT NULL );
-- Le scelte da cui impara lo stylist. Nessun legame con l'account né con l'indirizzo IP: "sessione" nasce a ogni apertura e non si salva sul telefono.
CREATE TABLE IF NOT EXISTS eventi (
  id INTEGER PRIMARY KEY, giorno TEXT NOT NULL, sessione TEXT NOT NULL, tipo TEXT NOT NULL, genere TEXT NOT NULL,
  capi TEXT NOT NULL DEFAULT '[]', dati TEXT );
CREATE INDEX IF NOT EXISTS eventi_giorno ON eventi (giorno);
-- Un numero al giorno per sapere se lo stylist migliora davvero.
CREATE TABLE IF NOT EXISTS misure ( giorno TEXT NOT NULL, genere TEXT NOT NULL, visite INTEGER, look INTEGER, con_scelta INTEGER, comprati INTEGER, scambi INTEGER, PRIMARY KEY (giorno, genere) );
