Cypress.Commands.add('signInByEmail', (email: string) => {
  cy.visit('/');
  cy.get('input[type="email"], input[name*="email" i], input[placeholder*="email" i]')
    .first()
    .clear()
    .type(email);
  cy.contains('button', /sign in|enter|continue|log in/i).click();
});
