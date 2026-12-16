<p align="center">
  <img src="ui/src/assets/isola-logo.jpg" alt="Isola Aux" width="320">
</p>

<p align="center">
  <b>Stem separation, chords, synced lyrics and real-time tempo &amp; pitch, on your own PC.</b><br>
  <b>Separa gli strumenti, accordi, testi a tempo, tempo e tonalità in tempo reale, sul tuo PC.</b>
</p>

<p align="center"><a href="#english">English</a> · <a href="#italiano">Italiano</a></p>

![Isola Aux: mixer, waveforms and chords / mixer, forme d'onda e accordi](immagini/editor.png)

| Chords and guitar diagrams / Accordi e schemi per chitarra | Stage view / Schermata "palco" |
|---|---|
| ![Chords panel / Pannello accordi](immagini/accordi.png) | ![Stage view with lyrics / Palco con il testo](immagini/palco.png) |

# English

Free Windows app to **practise and play along with your own songs**: it separates the instruments, changes tempo and key in real time, and shows chords and lyrics in sync with the music. Everything runs on your PC: your songs are never uploaded.

> The app's interface is in **Italian** only, for now.

## Features

- **Stem separation**: vocals, drums, bass, guitar and other, from an audio or video file on your computer (MP3, WAV, FLAC, M4A, AAC, OGG, OPUS, WMA, AIFF, MP4, M4V, MOV, MKV, WEBM, AVI, WMV)
- **Mixer**: volume, mute, solo and pan for each instrument
- **Tempo and key** in real time: 50-150%, ±12 semitones, A4 tuning
- **Smart metronome** that follows the real beat of the song, with count-in
- **Chords** bar by bar, with guitar diagrams, and **key** detection; you can correct them by hand
- **Synced lyrics**, from [LRCLIB](https://lrclib.net) or transcribed from the vocals
- **A-B loop**, library with playlists, and a "stage" view to play a whole playlist
- **Export** of the mix or the single stems (MP3, WAV, FLAC, M4A, OGG) and of the chords as PDF

## Installation

You need 64-bit Windows 10 or 11. The [Releases](../../releases) page has two versions:

- **`IsolaAux-Setup-x.y.z.exe`**: guided installer, no administrator rights needed
- **`Isola-Aux-portable-x.y.z.zip`**: extract it and run `Isola Aux.exe`; songs and settings stay in its folder

On first start the app downloads the AI models (about 600 MB, only once); after that it also works offline. No graphics card is needed: separation runs on the processor and takes a few minutes per song.

The app has no paid digital signature, so Windows may show "Windows protected your PC". Download it only from this page; to start it: *More info → Run anyway*.

## Permitted use and responsibility

Isola Aux is a free program made for personal, non-commercial music study. This is a translation: the [Italian text](#uso-consentito-e-responsabilità) is the one shown in the app.

- Use it only with songs and videos that you own or have the right to use (CDs and files you bought, your own recordings, freely licensed music).
- Isola Aux does not provide or distribute music: you choose the files to import, and you are responsible for respecting copyright and the terms of use of the sites they come from.
- Do not publish, share or sell separated tracks, mixes, backing tracks or exports made from protected songs without permission from the rights holders.
- The app uses the internet only to download the AI models and to search for lyrics on LRCLIB (sending artist, title and duration).
- The program is provided "as is", without warranties (Apache License 2.0). The author is not liable for damages or for unlawful use by others.

## Privacy

No sign-up, no statistics, no ads. The app connects to the internet only to download the AI models and to search for lyrics on LRCLIB, to which it sends the artist, title and duration of the song.

## Building from source

You need [Node.js](https://nodejs.org) 24 and [Git](https://git-scm.com). Everything else is downloaded into the project folder, with nothing installed in the system. The PowerShell commands are in the [Italian section](#compilare-dai-sorgenti).

How it is made: React and TypeScript interface (`ui/`) inside Electron (`app/`), audio engine in an AudioWorklet with Signalsmith Stretch, processing in Python with FastAPI (`backend/`).

## Licenses

- The code of Isola Aux is released under the [Apache License 2.0](LICENSE). Author: [Alessandro Caforio](https://www.linkedin.com/in/alessandrocaforio/).
- **Logo and icons** are not covered by the Apache license: all rights reserved (see [NOTICE](NOTICE)). A modified version must use its own name, logo and icons.
- **FFmpeg** is included as a separate program under the LGPL 2.1 or later; its exact sources, with the build scripts, are attached to every release, together with those of libsndfile and soxr (LGPL).
- The list of all third-party components is in the app (click the logo) and in the program's `LICENZE-TERZI.txt` file.

---

# Italiano

Programma gratuito per Windows per **studiare e suonare sui tuoi brani**: separa gli strumenti, cambia tempo e tonalità in tempo reale, mostra accordi e testo a tempo con la musica. Tutto gira sul tuo PC: i brani non vengono mai caricati su internet.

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
- L'app usa internet solo per scaricare i modelli AI e per cercare i testi su LRCLIB (inviando artista, titolo e durata).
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
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-sndfile.ps1    # libsndfile per i pacchetti
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-portable.ps1   # versione portable
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-installer.ps1  # installer
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/sorgenti-lgpl.ps1    # sorgenti dei componenti LGPL da allegare
```

Com'è fatto: interfaccia in React e TypeScript (`ui/`) dentro Electron (`app/`), motore audio in un AudioWorklet con Signalsmith Stretch, elaborazione in Python con FastAPI (`backend/`).

## Licenze

- Il codice di Isola Aux è distribuito con licenza [Apache 2.0](LICENSE). Autore: [Alessandro Caforio](https://www.linkedin.com/in/alessandrocaforio/).
- **Logo e icone** non fanno parte della licenza Apache: tutti i diritti riservati (vedi [NOTICE](NOTICE)). Una versione modificata deve usare nome, logo e icone propri.
- **FFmpeg** è incluso come programma separato con licenza LGPL 2.1 o successiva; i sorgenti esatti, con gli script per ricompilarlo, sono allegati a ogni release, insieme a quelli di libsndfile e soxr (LGPL).
- L'elenco di tutti i componenti di terzi è nell'app (clic sul logo) e nel file `LICENZE-TERZI.txt` del programma.
