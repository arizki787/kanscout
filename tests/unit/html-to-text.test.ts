import { describe, expect, it } from "vitest";
import { htmlToPlainText } from "@/lib/html-to-text";

describe("htmlToPlainText", () => {
  it("strips entity-encoded Greenhouse HTML into readable plain text", () => {
    const greenhouseContent =
      '&lt;div class=&quot;content-intro&quot;&gt;&lt;p&gt;&lt;strong&gt;&lt;span data-contrast=&quot;auto&quot;&gt;About Us&lt;/span&gt;&lt;/strong&gt;&lt;span data-ccp-props=&quot;{&amp;quot;134233117&amp;quot;:false,&amp;quot;134233118&amp;quot;:false}&quot;&gt;&amp;nbsp;&lt;/span&gt;&lt;/p&gt;&lt;p&gt;We build reliable software.&lt;/p&gt;&lt;/div&gt;';

    expect(htmlToPlainText(greenhouseContent, { preserveNewlines: true })).toBe(
      "About Us\n\nWe build reliable software.",
    );
  });

  it("handles double-encoded HTML markup", () => {
    const doubleEncoded =
      "&amp;lt;div&amp;gt;&amp;lt;p&amp;gt;Role overview&amp;lt;/p&amp;gt;&amp;lt;ul&amp;gt;&amp;lt;li&amp;gt;Ship features&amp;lt;/li&amp;gt;&amp;lt;li&amp;gt;Write tests&amp;lt;/li&amp;gt;&amp;lt;/ul&amp;gt;&amp;lt;/div&amp;gt;";

    expect(htmlToPlainText(doubleEncoded, { preserveNewlines: true })).toBe(
      "Role overview\n\n- Ship features\n- Write tests",
    );
  });

  it("preserves readable formatting for lists, headings, and inline tags without stray spaces", () => {
    const html = `
      <h2>What you'll do</h2>
      <p>Build <strong>fast</strong>-paced tools and apply <a href="https://example.com">here</a>.</p>
      <ul>
        <li><p>Design APIs</p></li>
        <li>Collaborate with design &amp; product</li>
      </ul>
    `;

    expect(htmlToPlainText(html, { preserveNewlines: true })).toBe(
      "What you'll do\n\nBuild fast-paced tools and apply here.\n\n- Design APIs\n- Collaborate with design & product",
    );
  });

  it("collapses whitespace to a single line when preserveNewlines is false", () => {
    const html = "<p>Senior Engineer</p><p>Remote &amp; Hybrid</p>";
    expect(htmlToPlainText(html)).toBe("Senior Engineer Remote & Hybrid");
  });

  it("preserves plain-text angle brackets and generics", () => {
    expect(
      htmlToPlainText(
        "<p>Experience with Array&lt;string&gt;, latency &lt; 50ms, and &gt; 3 years.</p>",
        { preserveNewlines: true },
      ),
    ).toBe("Experience with Array<string>, latency < 50ms, and > 3 years.");
  });

  it("strips script, style, svg, and HTML comments", () => {
    const html =
      "<div><!-- hidden --><style>.a{color:red}</style><script>alert(1)</script><p>Visible text</p></div>";
    expect(htmlToPlainText(html, { preserveNewlines: true })).toBe(
      "Visible text",
    );
  });
});
