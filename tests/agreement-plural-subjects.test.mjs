import assert from "node:assert/strict";
import test from "node:test";
import { analyzeLocally } from "../packages/grammar/src/index.ts";

const agreement = (text, dialect = "en-GB") => analyzeLocally(text, { dialect }).issues.filter((issue) => issue.ruleId === "grammar-subject-verb-agreement");

test("plural-by-meaning subjects take plural be, have and do verbs", () => {
  for (const text of [
    "The poor are getting poorer.",
    "The rich are getting richer.",
    "The young are struggling.",
    "The old are forgotten.",
    "The elderly are cared for.",
    "The unemployed are looking for work.",
    "The homeless are sleeping rough.",
    "The blind are learning braille.",
    "The deaf are using sign language.",
    "The disabled are facing barriers.",
    "The needy are given food.",
    "The wealthy are paying more tax.",
    "The brave are rewarded.",
    "The meek are inheriting the earth.",
    "The accused are standing trial.",
    "The dead are remembered.",
    "The living are moving on.",
    "The missing are being searched for.",
    "The wounded are recovering.",
    "The police are investigating.",
    "The sheep are grazing.",
    "The deer are running.",
    "The fish are swimming.",
    "The aircraft are flying.",
    "The offspring are growing.",
    "The rest are waiting.",
    "The following are examples.",
    "The best are selected.",
    "The worst are rejected.",
    "The first are arriving.",
    "The second are leaving.",
    "The third are staying.",
    "The fourth are coming.",
    "The fifth are going.",
    "The last are here.",
    "The most are happy.",
    "The least are happy.",
    "The couple are happy.",
    "The pair are matching.",
    "The youth are protesting.",
    "The poor have little.",
    "The rich have plenty.",
    "The young have time.",
    "The elderly have experience.",
    "The police have arrived.",
    "The sheep have escaped.",
    "The rest have gone.",
    "The following have been chosen.",
    "The best have won.",
    "The first have arrived.",
    "The poor were given food.",
    "The rich were taxed.",
    "The police were called.",
    "The sheep were sheared.",
    "The rest were late.",
    "The following were selected.",
    "The best were chosen.",
    "The poor do not have much.",
    "The rich do not pay enough.",
    "The police do not carry guns.",
    "The rest do not know.",
    "The following do not apply.",
    "The best do not always win.",
  ]) {
    assert.deepEqual(agreement(text), [], text);
    assert.deepEqual(agreement(text, "en-US"), [], text);
  }
});

test("en-GB collective nouns take plural be, have and do verbs", () => {
  for (const text of [
    "The team are ready.",
    "The government have decided.",
    "The company are hiring.",
    "The family are here.",
    "The staff are trained.",
    "The jury have reached a verdict.",
    "The audience were silent.",
    "The board have approved the plan.",
    "The council are responsible.",
    "The class are full.",
    "The group are ready.",
    "The band are playing.",
    "The committee are meeting today.",
    "The crew are ready.",
    "The firm are hiring.",
    "The party are celebrating.",
    "The orchestra are tuning up.",
    "The choir are singing.",
    "The troupe are performing.",
    "The cabinet are divided.",
    "The parliament are debating.",
    "The public are concerned.",
    "The press are reporting.",
    "The management are reviewing.",
    "The workforce are returning.",
    "The enemy are retreating.",
    "The crowd are cheering.",
    "The majority are in favour.",
    "The minority are opposed.",
  ]) {
    assert.deepEqual(agreement(text), [], text);
  }
  for (const text of ["The team is ready.", "The government has decided.", "The committee is meeting today."]) {
    assert.deepEqual(agreement(text), [], text);
  }
});

test("en-US collective nouns still take singular agreement", () => {
  const cases = [
    ["The team are ready.", "is"],
    ["The government have decided.", "has"],
    ["The staff are trained.", "is"],
    ["The public are concerned.", "is"],
    ["The majority are in favour.", "is"],
  ];
  for (const [text, replacement] of cases) {
    const issues = agreement(text, "en-US");
    assert.equal(issues.length, 1, text);
    assert.equal(issues[0].replacement, replacement, text);
  }
  assert.deepEqual(agreement("The team is ready.", "en-US"), []);
});

test("genuine agreement errors still report the right fix", () => {
  const cases = [
    ["The results is clear.", "are"],
    ["The findings has value.", "have"],
    ["The latest results is useful.", "are"],
    ["The final result are ready.", "is"],
    ["The result show promise.", "shows"],
    ["The results shows steady improvement.", "show"],
  ];
  for (const [text, replacement] of cases) {
    const issues = agreement(text);
    assert.equal(issues.length, 1, text);
    assert.equal(issues[0].replacement, replacement, text);
  }
});

test("two agreement errors in opposite directions are judged separately", () => {
  const issues = agreement("The results is clear and the report are ready.");
  assert.deepEqual(issues.map((issue) => [issue.original, issue.replacement]), [["is", "are"], ["are", "is"]]);
  assert.deepEqual(agreement("The results are clear and the report is ready."), []);
});
