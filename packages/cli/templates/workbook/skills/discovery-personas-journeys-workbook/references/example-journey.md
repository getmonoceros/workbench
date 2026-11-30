# Reference journey (calibration)

A real journey, written and corrected by a human, from a product called Handout
(publish a finished artifact as a password-protected web page). It is here as the
**measure for form and level of detail** - how long the sentences are, how
concretely the actions are named, how much gets spelled out for a reader with no
prior knowledge.

**It is not a content template.** Do not carry Miriam, the consultancy or the
customer portal into another product. What you carry over is the shape.

Language note: this example is German because that was the product's output
language. Yours follows `workbook.yml` `language`; the shape is the same in any
language.

The prose is the human's. Three things were added when the example was moved into
Workbook form and are not human-corrected: the `capabilities` ids (they stand for
the brief's capability ids), the `expectations` refs, and the acceptance
criterion, derived from the actions and the outcome of the progression.

---

`journeys/J-001.md`:

```markdown
---
id: J-001
type: journey
title: "J-001: Ein neues Handout veröffentlichen und mit Passwort schützen"
owner: thorsten
status: blue
personas: [miriam]
capabilities: [artefakte-annehmen, dauerhafte-adresse, zugriff-schuetzen, zwei-wege, handouts-verwalten]
expectations: [miriam#wenige-schritte, miriam#material-im-haus]
---

Miriam veröffentlicht einen fertigen Prototyp als Handout, schützt ihn im selben
Schritt mit einem Passwort und gibt Adresse und Passwort mit der Termineinladung
weiter.

## Auslöser

Mittwoch, zwanzig nach sieben am Abend. Der Prototyp für das Kundenportal ist
fertig. Der Termin mit dem Kunden ist am nächsten Morgen um zehn.

## Verlauf

:::step{#42e3cd4}
Miriam ist Senior Consultant in einer Digitalberatung mit zwölf Leuten. Seit drei
Wochen arbeitet sie für einen regionalen Energieversorger, der sein Kundenportal
ablösen will. Das alte Portal ist inzwischen über zehn Jahre alt und verträgt eine
Auffrischung.
:::

:::step{#d13d2a8}
Da Miriam den Prototyp mit Claude Design erstellt hat und sie diesen nicht mit
Personen außerhalb ihrer Organisation teilen kann, entschließt sie sich, den
Prototyp in Handout zu veröffentlichen.
:::

:::step{#0f4fc25}
Dafür exportiert sie den Prototyp als einzelne HTML-Seite, die alles (HTML, CSS,
JS) enthält, und speichert sich diese auf ihrem Rechner. Danach loggt sie sich in
Handout ein und erstellt ein neues Handout. Sie lädt die zwischengespeicherte
HTML-Seite hoch und aktiviert die Option, um das Handout mit einem Passwort zu
schützen.
:::

:::step{#5efdc0f}
Nachdem das neue Handout veröffentlicht wurde, werden die Adresse zum Handout und
das Passwort zum Kopieren angeboten. Sie kopiert beides und fügt es in die
Termineinladung für den nächsten Morgen ein.
:::

:::step{#b49a856}
Auf ihrem persönlichen Dashboard sieht sie die bisherigen und auch das neue
Handout. Dort kann sie jederzeit die Adresse und das Passwort des Handouts
kopieren.
:::

:::step{#315539b}
Am nächsten Morgen: Der Termin hat begonnen. Jörg Wittmann öffnet die Adresse aus
der Termineinladung, gibt das Passwort ein und hat den Prototyp vor sich. Seine
Mitarbeiter:innen tun dasselbe auf ihren eigenen Rechnern. Alle können den
Prototypen selbständig ausprobieren und dadurch konstruktives Feedback an Miriam
geben.
:::

## Schmerzpunkte heute

:::pain[Der Prototyp kommt nicht aus dem Werkzeug heraus]{#nicht-aus-dem-werkzeug}
Claude Design kann ihn nicht mit Personen außerhalb der eigenen Organisation
teilen. Was sie gebaut hat, bleibt zunächst bei ihr, und der Kunde ist genau die
Person, die es sehen soll.
:::

:::pain[Als Anhang übernimmt der Empfänger die Mechanik]{#anhang-mechanik}
Sie exportiert eine HTML-Datei und verschickt sie. Der Kunde muss sie speichern
und lokal öffnen, und ob das gelingt, erfährt sie erst im Termin.
:::

:::pain[Sie kann das Material nicht schützen]{#nicht-schuetzbar}
Was in einem Postfach liegt, liegt dort ungeschützt und unbefristet. Für
unveröffentlichtes Kundenmaterial ist das die falsche Ablage, und sie hat keine
Alternative.
:::

:::pain[Im Termin probiert niemand selbst aus]{#niemand-probiert-aus}
Eine Datei liegt auf einem Rechner. Seine Mitarbeiter:innen können sie nicht
parallel öffnen, also schauen alle auf einen geteilten Bildschirm statt selbst zu
klicken.
:::

## Was die Anwendung ändert

:::change[Aus dem Werkzeug heraus nach außen]{#nach-aussen}
Exportieren, hochladen, veröffentlicht. Der Prototyp ist ohne Umweg für Menschen
außerhalb der Organisation erreichbar, ohne dass er dabei die eigene
Infrastruktur verlässt.
:::

:::change[Hochladen und Schützen sind ein Schritt]{#hochladen-und-schuetzen}
Beim Anlegen des Handouts aktiviert sie den Passwortschutz. Es gibt keinen
zweiten Schritt, den man vergessen könnte.
:::

:::change[Adresse und Passwort bleiben zur Hand]{#adresse-zur-hand}
Beides wird nach dem Veröffentlichen zum Kopieren angeboten und bleibt im
Dashboard abrufbar. Sie muss sich nichts notieren und nichts wiederfinden.
:::

:::change[Alle im Termin arbeiten selbst damit]{#alle-arbeiten-selbst}
Jörg Wittmann und seine Mitarbeiter:innen öffnen dieselbe Adresse auf ihren
eigenen Rechnern und probieren parallel aus. Das Feedback entsteht beim Benutzen,
nicht beim Zuschauen.
:::

## Abnahme

:::criterion[Veröffentlichen mit Passwortschutz]{#veroeffentlichen-mit-passwort}
**Gegeben** ein als einzelne HTML-Seite exportierter Prototyp,
**wenn** Miriam ein neues Handout anlegt, die Seite hochlädt und den
Passwortschutz aktiviert,
**dann** werden ihr Adresse und Passwort zum Kopieren angeboten, und wer beides
hat, öffnet den Prototyp im eigenen Browser.
:::
```

---

## What to read off this example

**The four movements are the steps of the progression.** The first step is the
starting situation (who she is, whose project, what the thing even is). The
second says why the product enters at all, out loud. Steps three to five are the
actions in order, each one named. The last step is the outcome: what is different
now.

**The trigger is the moment, not the setup.** Three sentences, a weekday and a
time. The situation belongs in the progression; if you put it in both, it stands
twice.

**The actions are named as actions**: export, save, log in, create, upload,
switch on the option, copy, paste. No reasoning about requirements, no derivation
of a solution.

**Every sentence is something the persona does, sees or gets.** Nothing about the
system's insides, nothing about which part is responsible for what, no verdict on
system behavior, no invented feelings. Jörg Wittmann appears as the customer who
opens the link, not as a persona of his own.

**The title names the action**, not the story: "Ein neues Handout veröffentlichen
und mit Passwort schützen".

**There is no risks section here**, and that is the normal case: nothing in the
dialog made delivering this journey uncertain. The section appears only when
someone names a risk, never to fill the file.

**The pain points name today's world** - the tool, the attachment, the mailbox,
the shared screen - and here each one happens to have its counterpart among the
changes. The two lists still stay independent: no link between them.

**The acceptance restates the path, it adds nothing.** Every clause of the
criterion is an action or an outcome that stands in the steps above.
