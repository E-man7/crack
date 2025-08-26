describe('Student Home Screen', () => {
  const baseUrl = 'http://localhost:8081';

  beforeEach(() => {
    cy.visit(baseUrl);
    // Sign in as parent/student
    cy.get('[data-cy=school-select], select[placeholder="Select School"]').select('School A');
    cy.get('[data-cy=role-select], select[placeholder="Select Role"]').select('parent');
    cy.get('[data-cy=adm-no-input], input[placeholder="Admission Number"]').type('42234');
    cy.get('[data-cy=password-input], input[placeholder="Password"]').type('123457');
    cy.get('[data-cy=sign-in-btn], button[type="submit"]').click();
    cy.url().should('include', '/Home');
  });

  it('renders welcome header and profile info', () => {
    cy.contains('Welcome Back').should('exist');
    cy.contains('ADM NO').should('exist');
    cy.get('img, [role="img"]').should('exist');
  });

  it('shows attendance card with percentage', () => {
    cy.contains('Attendance').should('exist');
    cy.get('text')
      .contains('%')
      .should('exist');
  });

  it('shows performance chart/card', () => {
    cy.contains('Performance').should('exist');
    // Chart is a canvas or SVG, but we can check for subject labels
    cy.get('text').contains('Math').should('exist'); // Adjust subject as per your data
  });

  it('shows fee cards and pie chart', () => {
    cy.contains('Annual Fee').should('exist');
    cy.contains('Amount Paid').should('exist');
    cy.contains('Outstanding').should('exist');
    // Pie chart is a canvas, but legend should be visible
    cy.contains('Paid Fees').should('exist');
    cy.contains('Outstanding Fees').should('exist');
  });

  it('shows notifications card', () => {
    cy.contains('View Notifications').should('exist');
  });

  it('can open and close profile image picker modal', () => {
    cy.get('img, [role="img"]').first().click();
    cy.contains('Choose Profile Image').should('exist');
    cy.contains('Cancel').click();
    cy.contains('Choose Profile Image').should('not.exist');
  });
});
