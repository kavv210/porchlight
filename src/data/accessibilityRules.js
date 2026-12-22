const accessibilityRules = {

  // ==========================================
  // 1. IMAGES AND ALTERNATIVE TEXT
  // ==========================================

  'image-alt': {
    category: 'Images and Media',
    meaning: 'An image does not have an accessible text alternative (alt text).',
    importance: 'Screen reader users may not understand the information or purpose of an informative image.',
    solution: 'Add descriptive alternative text to meaningful images. For decorative images, use alt="" so screen readers can ignore them.',
    badExample: '<img src="team.jpg">',
    goodExample: '<img src="team.jpg" alt="Our team working together">',
    wcagReference: 'WCAG 1.1.1 – Non-text Content (Level A).',
    testingTip: 'Inspect the image alt attribute. Ask whether the text communicates the image purpose, not just its appearance.',
    learnMoreUrl: 'https://www.w3.org/WAI/tutorials/images/'
  },

  // ==========================================
  // 2. COLOUR AND VISUAL DESIGN
  // ==========================================

  'color-contrast': {
    category: 'Colour and Visual Design',
    meaning: 'Some text does not have sufficient contrast against its background.',
    importance: 'People with low vision or colour-vision deficiencies may struggle to read content.',
    solution: 'Choose foreground and background colours with sufficient contrast. WCAG AA generally requires 4.5:1 for normal text and 3:1 for large text.',
    badExample: 'color: #cccccc;\nbackground-color: #ffffff;',
    goodExample: 'color: #222222;\nbackground-color: #ffffff;',
    wcagReference: 'WCAG 1.4.3 – Contrast (Minimum) (Level AA).',
    testingTip: 'Use a colour contrast analyser to measure the text and background colours. Check different states such as hover and focus too.',
    learnMoreUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html'
  },

  // ==========================================
  // 3. FORMS AND INPUTS
  // ==========================================

  'label': {
    category: 'Forms and Inputs',
    meaning: 'A form control is missing an accessible label.',
    importance: 'Users may not understand what information they need to enter. Screen readers need an accessible name to identify the field.',
    solution: 'Add a label and associate it with the form control using matching for and id attributes.',
    badExample: '<input id="email" type="email">',
    goodExample: '<label for="email">Email address</label>\n<input id="email" type="email">',
    wcagReference: 'Related to WCAG 1.3.1 – Info and Relationships and 3.3.2 – Labels or Instructions.',
    testingTip: 'Check that each field has an accessible name and that clicking its visible label focuses the correct field.',
    learnMoreUrl: 'https://www.w3.org/WAI/tutorials/forms/labels/'
  },

  'select-name': {
    category: 'Forms and Inputs',
    meaning: 'A select dropdown does not have an accessible name.',
    importance: 'Screen reader users may not know what the dropdown is asking them to select.',
    solution: 'Give the dropdown an associated label using the label element.',
    badExample: '<select>\n  <option>India</option>\n</select>',
    goodExample: '<label for="country">Country</label>\n<select id="country">\n  <option>India</option>\n</select>',
    wcagReference: 'Related to WCAG 1.3.1 and 3.3.2.',
    testingTip: 'Use a screen reader or browser accessibility inspector to check the dropdown accessible name.',
    learnMoreUrl: 'https://www.w3.org/WAI/tutorials/forms/'
  },

  'input-button-name': {
    category: 'Forms and Inputs',
    meaning: 'An input button does not have an accessible name.',
    importance: 'Assistive technology users may not understand the purpose of the button.',
    solution: 'Provide a meaningful value for the input button.',
    badExample: '<input type="submit">',
    goodExample: '<input type="submit" value="Submit form">',
    wcagReference: 'Related to WCAG 4.1.2 – Name, Role, Value (Level A).',
    testingTip: "Inspect the button's accessible name. It should describe the action it performs.",
    learnMoreUrl: 'https://www.w3.org/WAI/tutorials/forms/'
  },

  // ==========================================
  // 4. BUTTONS AND LINKS
  // ==========================================

  'button-name': {
    category: 'Buttons and Controls',
    meaning: 'A button does not have an accessible name.',
    importance: 'Screen reader users may not know what action the button performs.',
    solution: 'Add descriptive visible text or an appropriate accessible label.',
    badExample: '<button><img src="save.svg"></button>',
    goodExample: '<button type="button" aria-label="Save changes">\n  <img src="save.svg" alt="">\n</button>',
    wcagReference: 'WCAG 4.1.2 – Name, Role, Value (Level A).',
    testingTip: "Inspect the button's accessible name. Check that icon-only buttons have a meaningful name.",
    learnMoreUrl: 'https://www.w3.org/WAI/ARIA/apg/'
  },

  'link-name': {
    category: 'Links and Navigation',
    meaning: 'A link does not have an accessible name.',
    importance: 'Users may not understand the purpose or destination of the link.',
    solution: 'Give the link meaningful text or an appropriate accessible label.',
    badExample: '<a href="/contact"></a>',
    goodExample: '<a href="/contact">Contact us</a>',
    wcagReference: 'Related to WCAG 2.4.4 – Link Purpose (In Context) (Level A).',
    testingTip: 'Read links out of context using a screen reader or inspect their accessible names.',
    learnMoreUrl: 'https://www.w3.org/WAI/tutorials/'
  },

  // ==========================================
  // 5. PAGE STRUCTURE AND LANDMARKS
  // ==========================================

  'landmark-one-main': {
    category: 'Page Structure and Landmarks',
    meaning: 'The page does not have a main landmark identifying its primary content.',
    importance: 'Screen reader users use landmarks to navigate directly to important page sections.',
    solution: 'Place the primary content inside a semantic main element. Avoid multiple main landmarks on the same page.',
    badExample: '<div class="content">\n  Main page content\n</div>',
    goodExample: '<main>\n  <h1>Welcome</h1>\n  <p>Main page content</p>\n</main>',
    wcagReference: 'Related to WCAG 1.3.1 – Info and Relationships (Level A).',
    testingTip: 'Inspect the accessibility tree or use a screen reader landmark list to check for a main landmark.',
    learnMoreUrl: 'https://www.w3.org/WAI/tutorials/page-structure/'
  },

  'region': {
    category: 'Page Structure and Landmarks',
    meaning: 'Some page content is not contained within a recognised landmark region.',
    importance: 'Landmarks help assistive technology users understand and navigate page sections.',
    solution: 'Organise page content using appropriate semantic elements such as header, nav, main and footer.',
    badExample: '<div>Navigation links</div>\n<div>Page content</div>',
    goodExample: '<nav aria-label="Main navigation">Links</nav>\n<main>Page content</main>',
    wcagReference: 'Related to WCAG 1.3.1 – Info and Relationships (Level A).',
    testingTip: 'Check the page landmark list and inspect content that is outside recognised regions.',
    learnMoreUrl: 'https://www.w3.org/WAI/tutorials/page-structure/regions/'
  },

  // ==========================================
  // 6. HEADINGS AND CONTENT STRUCTURE
  // ==========================================

  'page-has-heading-one': {
    category: 'Headings and Content Structure',
    meaning: 'The page does not contain a level-one heading (H1).',
    importance: 'A clear main heading helps users understand the topic and purpose of a webpage.',
    solution: 'Add a meaningful H1 that describes the main content of the page.',
    badExample: '<h2>Welcome to our website</h2>',
    goodExample: '<h1>Welcome to our website</h1>',
    wcagReference: 'Related to WCAG 2.4.6 – Headings and Labels (Level AA).',
    testingTip: 'Inspect the heading structure and check whether the page has a meaningful main heading.',
    learnMoreUrl: 'https://www.w3.org/WAI/tutorials/page-structure/headings/'
  },

  'heading-order': {
    category: 'Headings and Content Structure',
    meaning: 'Heading levels are being used in an order that may skip structural levels.',
    importance: 'An inconsistent heading structure can make content harder to understand and navigate.',
    solution: 'Organise headings according to the actual content hierarchy. Do not choose heading levels only for their visual size.',
    badExample: '<h1>Main heading</h1>\n<h3>Section heading</h3>',
    goodExample: '<h1>Main heading</h1>\n<h2>Section heading</h2>\n<h3>Subsection heading</h3>',
    wcagReference: 'Related to WCAG 1.3.1 – Info and Relationships and 2.4.6 – Headings and Labels.',
    testingTip: 'Review the heading outline. Check whether headings describe the sections that follow them.',
    learnMoreUrl: 'https://www.w3.org/WAI/tutorials/page-structure/headings/'
  },

  // ==========================================
  // 7. LANGUAGE AND DOCUMENT INFORMATION
  // ==========================================

  'html-has-lang': {
    category: 'Language and Document Information',
    meaning: 'The HTML document does not specify its default language.',
    importance: 'Screen readers may pronounce words incorrectly if they cannot identify the language.',
    solution: 'Add the appropriate language code to the HTML element.',
    badExample: '<html>',
    goodExample: '<html lang="en">',
    wcagReference: 'WCAG 3.1.1 – Language of Page (Level A).',
    testingTip: 'Inspect the opening HTML element and confirm that its lang value correctly identifies the page language.',
    learnMoreUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/language-of-page.html'
  },

  'document-title': {
    category: 'Language and Document Information',
    meaning: 'The webpage does not have a meaningful document title.',
    importance: 'The title helps users identify the page in browser tabs, search results and assistive technology.',
    solution: 'Add a descriptive title inside the head element. Make it specific to the page.',
    badExample: '<head>\n</head>',
    goodExample: '<head>\n  <title>Contact Us | AccessLens Demo</title>\n</head>',
    wcagReference: 'WCAG 2.4.2 – Page Titled (Level A).',
    testingTip: 'Check the browser tab and document title. It should describe the page content.',
    learnMoreUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/page-titled.html'
  },

  // ==========================================
  // 8. ARIA AND SEMANTIC HTML
  // ==========================================

  'aria-valid-attr': {
    category: 'ARIA and Semantic HTML',
    meaning: 'An element uses an ARIA attribute that is not recognised as valid.',
    importance: 'Invalid attributes may prevent assistive technologies from understanding an element correctly.',
    solution: 'Use valid ARIA attributes and check spelling and supported roles. Prefer native HTML elements whenever possible.',
    badExample: '<button aria-labl="Close menu">X</button>',
    goodExample: '<button aria-label="Close menu">X</button>',
    wcagReference: 'Related to WCAG 4.1.2 – Name, Role, Value (Level A).',
    testingTip: "Inspect the element's role, name, states and properties in the browser accessibility inspector.",
    learnMoreUrl: 'https://www.w3.org/WAI/ARIA/apg/'
  },

  'aria-required-attr': {
    category: 'ARIA and Semantic HTML',
    meaning: 'An element is missing an ARIA attribute required for its assigned role.',
    importance: 'Assistive technologies may not receive all the information needed to interpret the element.',
    solution: 'Add the required attributes for the selected ARIA role, or use a suitable native HTML element.',
    badExample: '<div role="checkbox">Accept terms</div>',
    goodExample: '<input type="checkbox"> Accept terms',
    wcagReference: 'Related to WCAG 4.1.2 – Name, Role, Value (Level A).',
    testingTip: "Check the ARIA role requirements and test the control's name, role, state and keyboard behaviour.",
    learnMoreUrl: 'https://www.w3.org/WAI/ARIA/apg/'
  },

  'aria-hidden-focus': {
    category: 'ARIA and Keyboard Accessibility',
    meaning: 'An element hidden from assistive technology contains an element that can still receive keyboard focus.',
    importance: 'Keyboard users may reach content that screen reader users cannot perceive.',
    solution: 'Ensure hidden content cannot receive keyboard focus. When hiding a section, manage its visibility and focus behaviour correctly.',
    badExample: '<div aria-hidden="true">\n  <button>Hidden control</button>\n</div>',
    goodExample: '<div hidden>\n  <button>Hidden control</button>\n</div>',
    wcagReference: 'Related to WCAG 2.1.1 – Keyboard and 4.1.2 – Name, Role, Value.',
    testingTip: 'Use the Tab key and a screen reader to check whether hidden controls can still receive focus.',
    learnMoreUrl: 'https://www.w3.org/WAI/ARIA/apg/'
  },

  // ==========================================
  // 9. EMBEDDED CONTENT
  // ==========================================

  'frame-title': {
    category: 'Embedded Content',
    meaning: 'An iframe does not have a descriptive title.',
    importance: 'Screen reader users may not understand the purpose of embedded content.',
    solution: 'Give the iframe a meaningful title describing its content or purpose.',
    badExample: '<iframe src="map.html"></iframe>',
    goodExample: '<iframe src="map.html" title="Office location map"></iframe>',
    wcagReference: 'Related to WCAG 4.1.2 – Name, Role, Value (Level A).',
    testingTip: "Inspect the iframe's accessible name and check whether its title describes the embedded content.",
    learnMoreUrl: 'https://www.w3.org/WAI/WCAG22/quickref/'
  },

  // ==========================================
  // 10. IDENTIFIERS AND ELEMENT RELATIONSHIPS
  // ==========================================

  'duplicate-id-aria': {
    category: 'HTML Structure',
    meaning: 'An HTML id used by an ARIA relationship is duplicated.',
    importance: 'Assistive technologies may associate elements with the wrong labels or descriptions.',
    solution: 'Make every id unique and ensure ARIA references point to the intended element.',
    badExample: '<div id="email-label">Email</div>\n<div id="email-label">Work email</div>',
    goodExample: '<label id="email-label" for="email">Email</label>\n<input id="email" aria-labelledby="email-label">',
    wcagReference: 'Related to WCAG 1.3.1 – Info and Relationships and 4.1.2 – Name, Role, Value.',
    testingTip: 'Search the document for repeated IDs and inspect every aria-labelledby and aria-describedby reference.',
    learnMoreUrl: 'https://www.w3.org/WAI/tutorials/'
  },

  // ==========================================
  // 11. INTERACTIVE ELEMENTS
  // ==========================================

  'nested-interactive': {
    category: 'Keyboard and Interactive Elements',
    meaning: 'One interactive element is nested inside another interactive element.',
    importance: 'Nested controls can create confusing keyboard navigation and unpredictable screen reader behaviour.',
    solution: 'Separate interactive controls instead of placing one interactive element inside another.',
    badExample: '<button>Open details <a href="/details">Read more</a></button>',
    goodExample: '<button>Open details</button>\n<a href="/details">Read more</a>',
    wcagReference: 'Related to WCAG 4.1.2 – Name, Role, Value.',
    testingTip: 'Navigate using the Tab key and inspect the accessibility tree for nested interactive controls.',
    learnMoreUrl: 'https://www.w3.org/WAI/ARIA/apg/'
  },

  // ==========================================
  // 12. TABLES AND DATA
  // ==========================================

  'td-headers-attr': {
    category: 'Tables and Data',
    meaning: 'A table data cell may have an incorrect headers attribute reference.',
    importance: 'Screen reader users may not be able to identify which headings describe the data.',
    solution: 'Ensure headers attributes refer to existing header cell IDs in the same table.',
    badExample: '<th id="name">Name</th>\n<td headers="missing-id">Asha</td>',
    goodExample: '<th id="name">Name</th>\n<td headers="name">Asha</td>',
    wcagReference: 'Related to WCAG 1.3.1 – Info and Relationships (Level A).',
    testingTip: 'Inspect the table structure and test whether column and row headers are announced with data cells.',
    learnMoreUrl: 'https://www.w3.org/WAI/tutorials/tables/'
  },

  // ==========================================
  // 13. KEYBOARD ACCESSIBILITY
  // ==========================================

  'bypass': {
    category: 'Keyboard Accessibility',
    meaning: 'The page does not provide an adequate mechanism to bypass repeated content.',
    importance: 'Keyboard users may have to navigate through repeated navigation elements on every page.',
    solution: 'Provide a skip link that takes users directly to the main content.',
    badExample: '<header>Repeated navigation links</header>\n<main id="main">Page content</main>',
    goodExample: '<a href="#main">Skip to main content</a>\n<header>Repeated navigation links</header>\n<main id="main">Page content</main>',
    wcagReference: 'WCAG 2.4.1 – Bypass Blocks (Level A).',
    testingTip: 'Reload the page and press Tab. Check whether a skip link appears and moves focus to the main content.',
    learnMoreUrl: 'https://www.w3.org/WAI/tutorials/page-structure/'
  }

};


// ==========================================
// EXPLANATION LOOKUP FUNCTION
// ==========================================

export function getIssueExplanation(issue) {

  // Find the matching rule using the axe-core rule ID.
  const rule = accessibilityRules[issue.id];

  // If we do not have a custom explanation,
  // use the technical information returned by axe-core.
  if (!rule) {
    return {
      category: 'Other Accessibility Issues',

      meaning:
        issue.description ||
        issue.help ||
        'An accessibility issue was detected.',

      importance:
        'This issue may create difficulties for people using assistive technologies or alternative ways of interacting with websites.',

      solution:
        issue.help ||
        'Review the affected elements and consult the official remediation guidance.',

      badExample: null,
      goodExample: null,
      example: null,

      wcagReference:
        'Check the relevant WCAG guidance for this rule.',

      testingTip:
        'Inspect the affected element and test it with keyboard navigation and assistive technology where appropriate.',

      learnMoreUrl:
        issue.helpUrl || 'https://www.w3.org/WAI/tutorials/',

      helpUrl: issue.helpUrl || null,
      isCustom: false
    };
  }

  // Return our explanation and preserve the old "example"
  // property so the existing App.jsx can still use it.
  return {
    ...rule,

    example: rule.goodExample || null,

    helpUrl: issue.helpUrl || null,

    isCustom: true
  };
}

export default accessibilityRules;