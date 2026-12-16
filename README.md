# Isola Aux

Programma gratuito per Windows per **studiare e suonare sui tuoi brani**: separa gli strumenti, cambia tempo e tonalità in tempo reale, mostra accordi e testo a tempo con la musica. Tutto gira sul tuo PC: i brani non vengono mai caricati su internet.

*Isola Aux is a free Windows app (in Italian) to practise and play along with your own songs: stem separation, real-time tempo and pitch, chords, synced lyrics, smart metronome. Everything runs locally.*

## Cosa fa

- **Separa** voce, batteria, basso, chitarra e altro da un file audio o video del computer (MP3, WAV, FLAC, M4A, AAC, OGG, OPUS, WMA, AIFF, MP4, M4V, MOV, MKV, WEBM, AVI, WMV)
- **Mixer**: volume, muto, solo e bilanciamento per ogni strumento
- **Tempo e tonalità** in tempo reale: 50-150%, ±12 semitoni, accordatura del La
- **Metronomo** che segue il tempo vero del brano, con conteggio iniziale
- **Accordi** battuta per battuta, con gli schemi per chitarra, e **tonalità**; si possono correggere a mano
- **Testi** sincronizzati, da [LRCLIB](https://lrclib.net) o trascritti dalla voce
- **Loop A-B**, libreria con playlist, schermata "palco" per suonare una playlist intera
- **Export** del mix o delle singole tracce (MP3, WAV, FLAC, M4A, OGG) e degli accordi in PDF

## Installazione

Serve Windows 10 o 11 a 64 bit. Nella pagina [Releases](../../releases) ci sono due versioni:

- **`IsolaAux-Setup-x.y.z.exe`**: installazione guidata, senza bisogno di essere amministratore
- **`Isola-Aux-portable-x.y.z.zip`**: si estrae e si avvia `Isola Aux.exe`; brani e impostazioni restano nella sua cartella

Al primo avvio l'app scarica i modelli AI (circa 600 MB, una volta sola); poi funziona anche senza internet. Non serve una scheda video: la separazione usa il processore e richiede qualche minuto per brano.

Il programma non ha una firma digitale a pagamento, quindi Windows può mostrare l'avviso "PC protetto da Windows". Scaricalo solo da questa pagina; per avviarlo: *Ulteriori informazioni → Esegui comunque*.

## Uso consentito e responsabilità

Isola Aux è un programma gratuito pensato per lo studio musicale personale e non commerciale.

- Usalo solo con brani e video che possiedi o che hai il diritto di usare (CD e file acquistati, registrazioni tue, brani con licenza libera).
- Isola Aux non fornisce né distribuisce musica: sei tu a scegliere i file da importare, e sei responsabile del rispetto del diritto d'autore e delle condizioni d'uso dei siti da cui provengono.
- Non pubblicare, condividere o vendere tracce separate, mix, basi o export ottenuti da brani protetti senza il permesso di chi ne ha i diritti.
- L'app usa internet solo per scaricare i modelli AI e per cercare i testi su LRCLIB (inviando artista e titolo).
- Il programma è fornito "così com'è", senza garanzie (licenza Apache 2.0). L'autore non risponde di danni né dell'uso illecito che altri ne facciano.

## Privacy

Nessuna registrazione, nessuna statistica, nessuna pubblicità. L'app si collega a internet solo per scaricare i modelli AI e per cercare i testi su LRCLIB, a cui invia artista, titolo e durata del brano.

## Compilare dai sorgenti

Servono [Node.js](https://nodejs.org) 24 e [Git](https://git-scm.com). Tutto il resto (Python, librerie, FFmpeg di sviluppo) viene scaricato dentro la cartella del progetto, senza installare nulla nel sistema. In PowerShell:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/setup.ps1            # prepara l'ambiente
.\avvia.bat                                                                      # avvia l'app
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/check-fast.ps1       # controlli e test
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-ffmpeg.ps1     # FFmpeg LGPL per i pacchetti
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-portable.ps1   # versione portable
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-installer.ps1  # installer
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/sorgenti-ffmpeg.ps1  # sorgenti di FFmpeg da allegare
```

Com'è fatto: interfaccia in React e TypeScript (`ui/`) dentro Electron (`app/`), motore audio in un AudioWorklet con Signalsmith Stretch, elaborazione in Python con FastAPI (`backend/`).

## Licenze

- Il codice di Isola Aux è distribuito con licenza [Apache 2.0](LICENSE). Autore: [Alessandro Caforio](https://www.linkedin.com/in/alessandrocaforio/).
- **Logo e icone** non fanno parte della licenza Apache: tutti i diritti riservati (vedi [NOTICE](NOTICE)). Una versione modificata deve usare nome, logo e icone propri.
- **FFmpeg** è incluso come programma separato con licenza LGPL 2.1 o successiva; i sorgenti esatti, con gli script per ricompilarlo, sono allegati a ogni release.
- L'elenco di tutti i componenti di terzi è nell'app (clic sul logo) e nel file `LICENZE-TERZI.txt` del programma.
