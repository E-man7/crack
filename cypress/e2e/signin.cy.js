// cypress.config.test.ts

describe('Role-based Sign In and Navigation', () => {
  const baseUrl = 'http://localhost:8081';

  beforeEach(() => {
    cy.visit(baseUrl);
  });

  it('Parent can sign in and is navigated to Home', () => {
    // Select School A
    cy.get('[data-cy=school-select], select[placeholder="Select School"]').select('School A');

    // Select Parent role
    cy.get('[data-cy=role-select], select[placeholder="Select Role"]').select('parent');

    // Enter Admission Number
    cy.get('[data-cy=adm-no-input], input[placeholder="Admission Number"]').type('42234');

    // Enter Password
    cy.get('[data-cy=password-input], input[placeholder="Password"]').type('123457');

    // Submit
    cy.get('[data-cy=sign-in-btn], button[type="submit"]').click();

    // Assert navigation to Home (StudentTabs)
    cy.url().should('include', '/Home');
    cy.contains('Welcome').should('exist'); // Adjust as per actual Home screen content
  });

  it('Teacher can sign in and is navigated to TeacherTabs', () => {
    // Select School A
    cy.get('[data-cy=school-select], select[placeholder="Select School"]').select('School A');

    // Select Teacher role
    cy.get('[data-cy=role-select], select[placeholder="Select Role"]').select('teacher');

    // Enter TSC Number
    cy.get('[data-cy=tsc-number-input], input[placeholder="TSC Number"]').type('79705');

    // Enter Password
    cy.get('[data-cy=password-input], input[placeholder="Password"]').type('123456');

    // Submit
    cy.get('[data-cy=sign-in-btn], button[type="submit"]').click();

    // Assert navigation to TeacherTabs
    cy.url().should('include', '/TeacherTabs');
    cy.contains('Teacher').should('exist'); // Adjust as per actual TeacherTabs content
  });
});