describe('E2E: Mobile viewport (390x844)', () => {
  const email = 'alice@example.com';

  it('renders cleanly and supports navigation without horizontal overflow', () => {
    cy.viewport(390, 844);
    cy.signInByEmail(email);

    cy.get('body').should('be.visible');
    cy.window().then((win) => {
      expect(win.document.documentElement.scrollWidth).to.be.at.most(win.innerWidth + 1);
    });

    cy.contains('button:not([disabled])', /add to cart/i)
      .first()
      .click();
    cy.visit('/cart');
    cy.get('body').should('be.visible');

    cy.visit('/orders');
    cy.get('body').should('be.visible');
  });
});
