/// <reference types="cypress" />

export {};

declare global {
  namespace Cypress {
    interface Chainable {
      signInByEmail(email: string): Chainable<void>;
    }
  }
}
