## ADDED Requirements

### Requirement: Device-neutral answer graph
The service SHALL validate and persist a versioned semantic graph referring to existing answer text and components, with unique units, relations, importance and reading order. A graph SHALL NOT require physical dimensions or column spans. Invalid or absent graph declarations SHALL retain the complete readable content via the compatibility path.

#### Scenario: Same answer on different viewports
- **WHEN** a completed semantic answer is opened or resized on a wide or narrow client
- **THEN** all original text, visual data and semantic identities remain available without a further model call
- **AND** the client chooses the layout strategy from measured available space instead of platform identity

#### Scenario: Existing history
- **WHEN** an existing answer has a persisted region plan but no semantic graph
- **THEN** the service projects a lossless semantic adapter without mutating stored content
- **AND** explicit original-format, manually arranged and bound report paths retain their established behavior

### Requirement: Shared layout computation
The client SHALL preserve reading order and compare readable candidate rows across semantic units, accounting for importance, relations, minimum readable sizes, height imbalance and residual space. Narrow layouts SHALL prefer a reading flow with local compact peers. Resizing SHALL preserve mounted component identity and interaction state.

#### Scenario: Independent categories and accompanying table
- **WHEN** a wide viewport displays independent labeled categories and their table
- **THEN** the layout can organize the categories in multiple columns without separating a heading-only card from its table
- **AND** changing to a narrow viewport SHALL preserve the rows, values and selection or sorting while using a readable vertical flow
