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

## Free, with no earnings

Isola Aux is free and will stay free. It is a personal project, shared because it may be useful to other musicians: the author does not earn anything from it and does not want to.

- No price, no paid version, no ads.
- **No donations are requested**: there is no "donate" or "buy me a coffee" button, here or in the app.
- No data collection (see [Privacy](#privacy)).

## The separation model (Demucs) and its license

To separate the instruments Isola Aux uses **Demucs `htdemucs_6s`** by Meta AI. Demucs has two parts, with different licenses:

- the **code** is free software under the MIT license;
- the **weights**, that is the trained model, are **not** covered by the MIT license, and their license is not clear. In 2022 the author wrote that they are provided "only for scientific purposes" ([issue 327](https://github.com/facebookresearch/demucs/issues/327)); in 2026 he wrote that for the 6-stem model a non-commercial license (CC BY-NC) "likely" applies ([Demucs README](https://github.com/adefossez/demucs#license)).

That is why:

- Isola Aux **does not contain or distribute** the Demucs weights: on first start the app downloads them directly from Meta's server to your PC;
- Isola Aux is free and non-commercial, and you should use it in a non-commercial way too;
- **if the license of the weights becomes clearer** and does not allow this use, or if their authors ask for it, this publication will be reconsidered: the model will be replaced, or the program withdrawn.

To report a problem, open an [issue](../../issues) on this page.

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
- **AI models**, downloaded on first use and not part of the packages (except lv-chordia): Demucs `htdemucs_6s` (weights with an unclear license, see [above](#the-separation-model-demucs-and-its-license)), beat_this, Whisper small and lv-chordia (MIT, as declared by their authors).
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

## Gratis e senza guadagni

Isola Aux è gratuito e resterà gratuito. È un progetto personale, condiviso perché può essere utile ad altri musicisti: l'autore non ci guadagna nulla e non vuole guadagnarci.

- Nessun prezzo, nessuna versione a pagamento, nessuna pubblicità.
- **Nessuna donazione è richiesta**: non c'è un pulsante "dona" od "offrimi un caffè", né qui né nell'app.
- Nessuna raccolta di dati (vedi [Privacy](#privacy-1)).

## Il modello di separazione (Demucs) e la sua licenza

Per separare gli strumenti Isola Aux usa **Demucs `htdemucs_6s`** di Meta AI. Demucs ha due parti, con licenze diverse:

- il **codice** è software libero con licenza MIT;
- i **pesi**, cioè il modello già addestrato, **non** sono coperti dalla licenza MIT e la loro licenza non è chiara. Nel 2022 l'autore ha scritto che sono forniti "solo per scopi scientifici" ([issue 327](https://github.com/facebookresearch/demucs/issues/327)); nel 2026 ha scritto che per il modello a 6 tracce vale "probabilmente" una licenza non commerciale (CC BY-NC) ([README di Demucs](https://github.com/adefossez/demucs#license)).

Per questo:

- Isola Aux **non contiene e non distribuisce** i pesi di Demucs: al primo avvio l'app li scarica direttamente dal server di Meta sul tuo PC;
- Isola Aux è gratuito e non commerciale, e anche tu devi usarlo in modo non commerciale;
- **se la licenza dei pesi diventerà più chiara** e non permetterà questo uso, o se i loro autori lo chiederanno, questa pubblicazione verrà rimessa in discussione: il modello verrà sostituito, oppure il programma ritirato.

Per segnalare un problema apri una [issue](../../issues) in questa pagina.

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
- **Modelli AI**, scaricati al primo uso e non compresi nei pacchetti (tranne lv-chordia): Demucs `htdemucs_6s` (pesi con licenza non chiara, vedi [sopra](#il-modello-di-separazione-demucs-e-la-sua-licenza)), beat_this, Whisper small e lv-chordia (MIT, come dichiarato dai loro autori).
- L'elenco di tutti i componenti di terzi è nell'app (clic sul logo) e nel file `LICENZE-TERZI.txt` del programma.
