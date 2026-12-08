describe('E2E: Order expiration', () => {
  const email = 'alice@example.com';

  it('marks an unpaid order as expired after the configured expiry window', () => {
    cy.intercept('POST', '**/api/orders').as('createOrder');

    cy.signInByEmail(email);
    cy.contains('button:not([disabled])', /add to cart/i)
      .first()
      .click();

    cy.visit('/cart');
    cy.contains('a, button', /go to checkout|checkout/i)
      .first()
      .click();
    cy.url().should('include', '/checkout');

    cy.contains('button', /place order|create order|submit order/i).click();
    cy.wait('@createOrder').its('response.statusCode').should('be.oneOf', [200, 201]);

    // With ORDER_EXPIRY_MINUTES=1 and frequent scan interval, status should reach expired within ~95s
    cy.contains(/\bexpired\b/i, { timeout: 95_000 }).should('be.visible');
  });
});
