package main

import (
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"strings"
)

type reviewThread struct {
	ID         string             `json:"id"`
	Comment    int                `json:"comment"`
	Resolved   bool               `json:"resolved"`
	Resolvable bool               `json:"resolvable"`
	Notes      []reviewRemoteNote `json:"notes"`
}
type reviewRemoteNote struct {
	Author string `json:"author"`
	Text   string `json:"text"`
	File   string `json:"file,omitempty"`
	Line   int    `json:"line,omitempty"`
}

func (h reviewHostClient) threads(r *review) ([]reviewThread, error) {
	if h.Provider == "GitLab" {
		return h.gitlabThreads(r)
	}
	var threads []reviewThread
	parts := strings.SplitN(h.Slug, "/", 2)
	variables := reviewPayload{"owner": parts[0], "name": parts[1], "number": r.Number}
	const query = `query($owner:String!, $name:String!, $number:Int!, $cursor:String){
 repository(owner:$owner,name:$name){pullRequest(number:$number){
 reviewThreads(first:25,after:$cursor){pageInfo{hasNextPage endCursor} nodes{
 id isResolved comments(first:100){nodes{databaseId author{login} body path line}}
 }}}}}`
	for {
		var result struct {
			Errors []any
			Data   struct {
				Repository struct {
					PullRequest struct {
						ReviewThreads struct {
							PageInfo struct {
								HasNextPage bool
								EndCursor   string
							}
							Nodes []struct {
								ID         string
								IsResolved bool
								Comments   struct {
									Nodes []struct {
										DatabaseID, Line int
										Author           hostPerson
										Body, Path       string
									}
								}
							}
						}
					}
				}
			}
		}
		err := h.request("POST", "/graphql", reviewPayload{"query": query, "variables": variables}, &result)
		if err != nil {
			return nil, err
		}
		if len(result.Errors) > 0 {
			return nil, errors.New("GitHub could not read review threads. Check pull request access")
		}
		page := result.Data.Repository.PullRequest.ReviewThreads
		for _, node := range page.Nodes {
			t := reviewThread{ID: node.ID, Resolved: node.IsResolved, Resolvable: true}
			for _, c := range node.Comments.Nodes {
				if t.Comment == 0 {
					t.Comment = c.DatabaseID
				}
				t.Notes = append(t.Notes, reviewRemoteNote{Author: c.Author.name(), Text: redactReview(c.Body), File: c.Path, Line: c.Line})
			}
			threads = append(threads, t)
		}
		if !page.PageInfo.HasNextPage || len(threads) >= 500 {
			break
		}
		variables["cursor"] = page.PageInfo.EndCursor
	}
	return threads, nil
}
func (h reviewHostClient) gitlabThreads(r *review) ([]reviewThread, error) {
	var threads []reviewThread
	for page := 1; page <= 10; page++ {
		var data []struct {
			ID    string
			Notes []struct {
				ID                           int
				Author                       hostPerson
				Body                         string
				System, Resolved, Resolvable bool
				Position                     struct {
					Path string `json:"new_path"`
					Line int    `json:"new_line"`
				}
			}
		}
		if e := h.request("GET", fmt.Sprintf("%s/discussions?per_page=50&page=%d", h.path(r.Number), page), nil, &data); e != nil {
			return nil, e
		}
		for _, row := range data {
			t := reviewThread{ID: row.ID}
			for _, n := range row.Notes {
				if n.System {
					continue
				}
				if t.Comment == 0 {
					t.Comment = n.ID
					t.Resolvable = n.Resolvable
					t.Resolved = n.Resolved
				}
				t.Notes = append(t.Notes, reviewRemoteNote{Author: n.Author.name(), Text: redactReview(n.Body), File: n.Position.Path, Line: n.Position.Line})
			}
			if len(t.Notes) > 0 {
				threads = append(threads, t)
			}
		}
		if len(data) < 50 {
			break
		}
	}
	return threads, nil
}

// IDs for writes must come from this request on the approved host.
func (h reviewHostClient) updateThread(r *review, q reviewAction) error {
	if !h.Publish {
		return errors.New("grant review comments before editing discussions")
	}
	for _, t := range r.Remote {
		if t.ID != q.Parent || t.ID == "" {
			continue
		}
		endpoint := h.path(r.Number)
		if q.Action == "replyHost" {
			if q.Text == "" {
				return errors.New("type a reply")
			}
			if h.Provider == "GitLab" {
				endpoint += "/discussions/" + url.PathEscape(t.ID) + "/notes"
			} else {
				endpoint += "/comments/" + strconv.Itoa(t.Comment) + "/replies"
			}
			return h.request("POST", endpoint, reviewPayload{"body": q.Text}, nil)
		}
		if !t.Resolvable {
			return errors.New("thread cannot be resolved")
		}
		if h.Provider == "GitLab" {
			return h.request("PUT", endpoint+"/discussions/"+url.PathEscape(t.ID), reviewPayload{"resolved": !t.Resolved}, nil)
		}
		mutation := "resolveReviewThread"
		if t.Resolved {
			mutation = "unresolveReviewThread"
		}
		query := "mutation($thread:ID!){" + mutation + "(input:{threadId:$thread}){thread{id isResolved}}}"
		var result struct{ Errors []any }
		if err := h.request("POST", "/graphql", reviewPayload{"query": query, "variables": reviewPayload{"thread": t.ID}}, &result); err != nil {
			return err
		}
		if len(result.Errors) > 0 {
			return errors.New("host rejected thread update")
		}
		return nil
	}
	return errors.New("refresh discussions before replying")
}
