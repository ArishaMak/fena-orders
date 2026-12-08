describe('E2E: Payment failure and retry', () => {
  const email = 'alice@example.com';

  it('handles a failed payment attempt and succeeds on retry', () => {
    cy.intercept('POST', '**/api/orders').as('createOrder');
    cy.intercept('POST', '**/api/orders/*/pay').as('payOrder');

    cy.signInByEmail(email);
    cy.contains('button:not([disabled])', /add to cart/i)
      .first()
      .click();

    cy.visit('/cart');
    cy.contains('a, button', /go to checkout|checkout/i)
      .first()
      .click();
    cy.contains('button', /place order|create order|submit order/i).click();
    cy.wait('@createOrder').its('response.statusCode').should('be.oneOf', [200, 201]);

    cy.contains('button', /simulate failed payment/i).click();
    cy.wait('@payOrder');

    cy.contains('button', /simulate successful payment/i).click();
    cy.wait('@payOrder').its('response.statusCode').should('be.oneOf', [200, 201]);
    cy.contains(/\bpaid\b/i).should('be.visible');
  });
});
