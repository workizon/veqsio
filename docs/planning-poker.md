# Planning poker

Open a board's backlog, choose **Planning poker**, pick a sprint or the backlog and start a session; others join from the same
place. The facilitator picks an issue, everyone votes with hidden cards (Fibonacci plus `?` and coffee by default, or a
0.5 to 100 deck), reveals, votes again if needed, and **Apply and next** saves the agreed value to Story points with issue
history.

## Permissions

* Seeing a session needs browse access to the project; voting needs comment or edit permission; starting needs edit.
* The facilitator, or whoever can manage sprints, runs the table. Saving points also needs edit permission on the issue.
* Card values are not sent to anyone before the reveal. Issues hidden by issue security show no key, title or votes.

## Switching it off

**Administration > Features and modules** (`poker`), for the instance or one project. The button disappears, the API answers
404, the live channel is refused and the data is kept.

## Not built

No history of past votes (only the applied story points remain); the issue list holds up to 500 issues.
