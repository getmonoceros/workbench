# Reference persona (calibration)

The persona that runs through `example-journey.md`, from a real, human-corrected
discovery of a product called Handout (publish a finished artifact as a
password-protected web page). Same purpose: **the measure for form and level of
detail**, not a content template. Do not carry Miriam into another product.

The text is German because that was the product's output language. The
`segments` id stands for the brief's audience group; the brief itself is not part
of this example.

---

`personas/miriam.md`:

```markdown
---
id: miriam
type: persona
title: Miriam Feldkamp, 38
owner: thorsten
role: die Beraterin, die jede Woche liefert
segments: [beraterinnen]
---

Senior Consultant in einer zwölfköpfigen Digitalberatung, meist an zwei bis drei
Kundenprojekten gleichzeitig. Sie erzeugt Prototypen, Konzepte und
Entscheidungsvorlagen, inzwischen zu einem guten Teil mit KI-Werkzeugen, was ihren
Ausstoß spürbar erhöht hat. Dadurch ist ihr Engpass gewandert: nicht das Erstellen
ist das Problem, sondern das Zeigen. Serverzugriff hat sie nicht und will sie
nicht; was sie braucht, ist ein Zugang zum Veröffentlichen, den ihr jemand einmal
einrichtet und der danach in jedem Projekt trägt. Ihr Ruf hängt daran, dass der
Kunde am Donnerstag das sieht, was sie am Mittwoch gebaut hat.

## Erwartungen

:::expectation[Wenige Schritte bis zur Adresse]{#wenige-schritte}
Zwischen dem fertigen Artefakt und einer weitergebbaren Adresse dürfen nur wenige
Schritte liegen. Über eine Projektlaufzeit macht sie das zwanzig Mal, und jeder
zusätzliche Schritt fällt zwanzig Mal an.
:::

:::expectation[Ein Link für das ganze Projekt]{#ein-link}
Sie gibt die Adresse einmal heraus und will danach nie wieder über Verteilung
nachdenken. Jede neue URL erzeugt Erklärungsbedarf bei Leuten, die sie nicht
zuverlässig erreicht.
:::

:::expectation[Einmal eingerichtet, dann nie wieder]{#einmal-einrichten}
Dass sie sich zum Hochladen ausweisen muss, versteht sie. Aber die Einrichtung
darf einmalig sein und nicht pro Projekt, pro Rechner oder nach jedem Update
erneut anfallen.
:::

:::expectation[Kundenmaterial bleibt im Haus]{#material-im-haus}
In den Prototypen stecken Geschäftslogik und Markenmaterial ihrer Kunden. Ein
Dienst, der die Dateien auf fremde Infrastruktur legt, ist keine Option, ganz
unabhängig davon, wie bequem er wäre.
:::
```

---

## What to read off this example

**The title is name and age, the `role` what she does.** "Die Beraterin, die
jede Woche liefert" is an activity, not an adjective.

**The summary is one paragraph and carries the bottleneck.** Not a CV: it says
where the problem sits ("nicht das Erstellen ist das Problem, sondern das
Zeigen") and what hangs on it.

**Each expectation is a short title plus one or two sentences of reasoning**, and
the reasoning gives a number or a consequence, not a restatement of the title.

**Four expectations, no more.** Each one motivates at least one core capability
of the brief, and each id is what a journey names when it meets it
(`miriam#wenige-schritte`).
