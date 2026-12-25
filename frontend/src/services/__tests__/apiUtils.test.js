import { describe, expect, it, vi } from "vitest";
import { fetchAllPages } from "../apiUtils";

describe("fetchAllPages", () => {
  it("forwards request config while fetching every page", async () => {
    const apiClient = {
      get: vi
        .fn()
        .mockResolvedValueOnce({
          data: {
            data: {
              data: [{ id: 1 }],
              meta: { page: 1, totalPages: 2, hasNextPage: true },
            },
          },
        })
        .mockResolvedValueOnce({
          data: {
            data: {
              data: [{ id: 2 }],
              meta: { page: 2, totalPages: 2, hasNextPage: false },
            },
          },
        }),
    };

    const contacts = await fetchAllPages(
      apiClient,
      "/contacts/suppliers",
      { include_books: true },
      200,
      { skipCache: true },
    );

    expect(contacts.map((contact) => contact.id)).toEqual([1, 2]);
    expect(apiClient.get).toHaveBeenNthCalledWith(1, "/contacts/suppliers", {
      skipCache: true,
      params: { page: 1, limit: 200, include_books: true },
    });
    expect(apiClient.get).toHaveBeenNthCalledWith(2, "/contacts/suppliers", {
      skipCache: true,
      params: { page: 2, limit: 200, include_books: true },
    });
  });
});
