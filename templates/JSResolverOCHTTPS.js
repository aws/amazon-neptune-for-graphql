/*
Copyright 2023 Amazon.com, Inc. or its affiliates. All Rights Reserved.
Licensed under the Apache License, Version 2.0 (the "License").
You may not use this file except in compliance with the License.
A copy of the License is located at
    http://www.apache.org/licenses/LICENSE-2.0
or in the "license" file accompanying this file. This file is distributed
on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either
express or implied. See the License for the specific language governing
permissions and limitations under the License.
*/

import { astFromValue, buildASTSchema, GraphQLError, GraphQLID, GraphQLInputObjectType, GraphQLNonNull, parse, typeFromAST } from 'graphql';

const useCallSubquery = false;

let schemaDataModel;
let schema;

/**
 * Initializes the schema from a given file path
 *
 * @param {object} schemaModel the path to the JSON schema data mode
 */
export function initSchema(schemaModel) {
    schemaDataModel = schemaModel;
    schema = buildASTSchema(schemaDataModel, { assumeValidSDL: true });
}

/**
 * Resolves a graph db query from a given App Sync graphQL query event.
 *
 * @param {string} event.field the graphQL field being queried
 * @param {object} event.arguments arguments that were passed into the query
 * @param {string} event.selectionSetGraphQL string representation of the graphQL selection set, formatted as GraphQL schema definition language (SDL)
 * @returns {string} the resolved graph db query
 */
export function resolveGraphDBQueryFromAppSyncEvent(event) {
    return resolveGraphDBQueryFromEvent({
        field: event.field,
        arguments: event.arguments,
        // fragments not yet supported in app sync - see https://github.com/aws-samples/appsync-with-postgraphile-rds/issues/18
        fragments: {},
        variables: event.variables,
        selectionSet: event.selectionSetGraphQL ? parse(event.selectionSetGraphQL).definitions[0].selectionSet : {}
    });
}

/**
 * Resolves a graph db query from a given graphQL query event.
 *
 * @param {string} event.field the graphQL field being queried
 * @param {object} event.arguments arguments that were passed into the query
 * @param {object} event.selectionSet the graphQL AST selection set
 * @param {object} event.variables optional query variables
 * @param {object} event.fragments optional query fragments
 * @returns {string} the resolved graph db query
 */
export function resolveGraphDBQueryFromEvent(event) {
    const fieldDef = getFieldDef(event.field);

    const args = [];
    for (const inputDef of fieldDef.arguments ?? []) {
        const value = event.arguments[inputDef.name.value];

        if (value) {
            let inputType = typeFromAST(schema, inputDef.type);
            if (inputType instanceof GraphQLNonNull && inputType.ofType) {
                // if non-null type, unwrap to the underlying type
                inputType = inputType.ofType;
            }
            const astValue = astFromValue(value, inputType);
            if (inputType instanceof GraphQLInputObjectType) {
                // retrieve an ID field which may not necessarily be named 'id'
                const idField = Object.values(inputType.getFields()).find(
                    // if field is of non-null type, check the underlying type as well
                    field => field.type?.name === GraphQLID.name || field.type?.ofType?.name === GraphQLID.name);
                if (idField) {
                    // check if id was an input arg
                    const idValue = astValue.fields.find(f => f.name.value === idField.name);
                    if (idValue?.value?.kind === 'IntValue') {
                        // graphql astFromValue function can convert ID integer strings into integer type
                        // if input args contain an id and the graphql library has interpreted the value as an int, change it to treat the value as a string
                        idValue.value.kind = 'StringValue';
                    }
                }
            }
            args.push({
                kind: 'Argument',
                name: { kind: 'Name', value: inputDef.name.value },
                value: astValue
            });
        }
    }

    const fieldNode = {
        kind: 'Field',
        name: { kind: 'Name', value: event.field },
        arguments: args,
        selectionSet: event.selectionSet
    };
    const queryDocument = {
        kind: 'Document',
        definitions: [
            {
                kind: 'OperationDefinition',
                operation: 'query',
                selectionSet: {
                    kind: 'SelectionSet',
                    selections: [fieldNode]
                }
            }
        ]
    };

    const graphQuery = resolveGraphDBQuery({
        queryObjOrStr: queryDocument, 
        variables: event.variables, 
        fragments: event.fragments
    });
    return graphQuery;
}

const matchStatements = []; // openCypher match statements
const withStatements = [];  // openCypher with statements
const returnString = [];    // openCypher return statements
let parameters = {};      // openCypher query parameters


function getRootTypeDefs() {
    return getTypeDefs(['Query', 'Mutation']);
}


function getTypeDefs(typeNameOrNames) {
    if (!Array.isArray(typeNameOrNames)) {
        typeNameOrNames = [typeNameOrNames];
    }

    return schemaDataModel.definitions.filter(
        def => def.kind === 'ObjectTypeDefinition' && typeNameOrNames.includes(def.name.value)
    );
}


function getFieldDef(fieldName) {
    const rootTypeDefs = getRootTypeDefs();

    for (const rootDef of rootTypeDefs) {
        const fieldDef = rootDef.fields.find(def => def.name.value === fieldName);

        if (fieldDef) {
            return fieldDef;
        }
    }
}


function getTypeAlias(typeName) {
    let alias = null;
    schemaDataModel.definitions.forEach(def => {
        if (def.kind === 'ObjectTypeDefinition') {
            if (def.name.value == typeName) {
                if (def.directives.length > 0) {
                    def.directives.forEach(directive => {
                        if (directive.name.value === 'alias') {
                            alias = directive.arguments[0].value.value;
                        }
                    });
                }
            }
        }
    });

    if (alias == null)
        return typeName
    else
        return alias;
}

function getSchemaInputTypeArgs (inputType, schemaInfo) {

    schemaDataModel.definitions.forEach(def => {
        if (def.kind === 'InputObjectTypeDefinition') {
            if (def.name.value == inputType) {
                def.fields.forEach(field => {
                    let arg = {name: '', type:''};
                    let alias = null;

                    arg.name = field.name.value;

                    if (field.type.kind === 'ListType') {
                        arg.type = field.type.type.name.value;
                    }

                    if (field.type.kind === 'NamedType') {
                        arg.type = field.type.name.value;
                    }

                    if (field.type.kind === 'NonNullType') {
                        arg.type = field.type.type.name.value;
                    }

                    if (field.directives.length > 0) {
                        field.directives.forEach(directive => {
                            if (directive.name.value === 'alias') {
                                alias = directive.arguments[0].value.value;
                            }
                            if (directive.name.value === 'id') {
                                schemaInfo.graphDBIdArgName = arg.name;
                            }
                        });
                    }

                    if (alias != null)
                        Object.assign(arg, {alias: alias});

                    schemaInfo.args.push(arg);
                });
            }
        }
    });
}


function getSchemaQueryInfo(name) {
    const r = {
        type: '', // rename functionType
        name: name,
        returnType: '',
        returnTypeAlias: '',
        pathName: '',
        returnIsArray: false,
        graphQuery: null,
        args: [],
        graphDBIdArgName: '',
        argOrderBy: [],
        argOptionsLimit: null,
        argOptionsOffset: null,
    };

    schemaDataModel.definitions.forEach(def => {
        if (def.kind != 'ObjectTypeDefinition') {
            return;
        }

        if (!(def.name.value === 'Query' || def.name.value === 'Mutation')) {
            return;
        }

        def.fields.forEach(field => {
            if (field.name.value != name) {
                return;
            }

            r.type = def.name.value;
            r.name = field.name.value;

            // Return type              
            if (field.type.kind === 'ListType') {
                r.returnIsArray = true;
                r.returnType = field.type.type.name.value;
            }

            if (field.type.kind === 'NamedType') {
                r.returnIsArray = false;
                r.returnType = field.type.name.value;
            }

            if (field.type.kind === 'NonNullType') {
                if (field.type.type.kind === 'NamedType') {
                    r.returnIsArray = false;
                    r.returnType = field.type.type.name.value;
                }
            }

            r.returnTypeAlias = getTypeAlias(r.returnType);
            r.pathName = r.name + '_' + r.returnType;

            // graphQuery
            if (field.directives.length > 0) {
                field.directives.forEach(directive => {
                    if (directive.name.value === 'graphQuery' || directive.name.value === 'Cypher' || directive.name.value === 'cypher')
                        r.graphQuery = directive.arguments[0].value.value;
                });
            }

            // args
            if (field.arguments.length > 0) {
                field.arguments.forEach(arg => {
                    if (arg.type.kind === 'NamedType') {
                        getSchemaInputTypeArgs(arg.type.name.value, r);
                    } else if (arg.type.kind === 'NonNullType') {
                        getSchemaInputTypeArgs(arg.type.type.name.value, r);
                    } else if (arg.type.kind === 'ListType') {
                        getSchemaInputTypeArgs(arg.type.type.type.name.value, r);
                    } else if (arg.type.type.name.value === 'String' || arg.type.type.name.value === 'Int' || arg.type.type.name.value === 'ID') {
                        r.args.push({name: arg.name.value, type: arg.type.type.name.value});
                    } else {
                        // GraphQL type input                        
                    }
                });
            }
        });

    });

    if (!r.returnType) {
        // if we ended up here it means there's an unhandled field type
        const message = `GraphQL query return type not found for ${name}`;
        console.error(message);
        throw new Error(message);
    }

    return r;
}


function getSchemaTypeInfo(lastTypeName, typeName, pathName) {
    const r = {
        name: typeName,
        type: '',
        typeAlias: '',
        pathName: pathName + '_' + typeName,
        isArray: false,
        isRelationship: false,
        relationship: {edgeType: '', direction: 'IN'},
        graphQuery: null
    };

    schemaDataModel.definitions.forEach(def => {
        if (def.kind === 'ObjectTypeDefinition') {
            if (def.name.value === lastTypeName) {
                def.fields.forEach(field => {
                    if (field.name.value === typeName) {
                        // isArray
                        if (field.type.kind === 'ListType') {
                            r.isArray = true;
                            r.type = field.type.type.name.value;
                        }
                        if (field.type.kind === 'NamedType') {
                            r.isArray = false;
                            r.type = field.type.name.value;
                        }
                        // isRelationship
                        if (field.directives.length > 0) {
                            field.directives.forEach(directive => {
                                if (directive.name.value === 'relationship') {
                                    r.isRelationship = true;
                                    directive.arguments.forEach(arg => {
                                        if (arg.name.value === 'type' || arg.name.value === 'edgeType') {
                                            r.relationship.edgeType = arg.value.value;
                                        }
                                        if (arg.name.value === 'direction') {
                                            r.relationship.direction = arg.value.value;
                                        }
                                    });
                                }
                            });
                        }
                    }
                });

            }
        }
    });

    r.typeAlias = getTypeAlias(r.type);

    return r;
}


function getSchemaFieldInfo(typeName, fieldName, pathName) {
    const r = {
        name: fieldName,
        alias: '',
        type: '',
        isSchemaType: false,
        pathName: '',
        isId: false,
        isArray: false,
        isRequired: false,
        graphQuery: null,
        relationship: null,
        args:[],
        graphDBIdArgName: '',
        argOrderBy: [],
        argOptionsLimit: null,
        argOptionsOffset: null,
    }

    schemaDataModel.definitions.forEach(def => {
        if (def.kind === 'ObjectTypeDefinition') {
            if (def.name.value === typeName) {
                def.fields.forEach(field => {
                    if (field.name.value === fieldName) {
                        r.name = field.name.value;
                        r.alias = r.name;
                        if (field.type.kind === 'ListType') {
                            r.isArray = true;
                            r.type = field.type.type.name.value;
                        }
                        if (field.type.kind === 'NamedType') {
                            r.isArray = false;
                            r.type = field.type.name.value;
                        }
                        if (field.type.kind === 'NonNullType') {
                            r.isArray = false;
                            r.type = field.type.type.name.value;
                        }
                        r.pathName = pathName + '_' + r.name;
                        if (field.directives.length > 0) {
                            field.directives.forEach(directive => {
                                if (directive.name.value === 'alias') {
                                    r.alias = directive.arguments[0].value.value;
                                }
                                if (directive.name.value === 'graphQuery' || directive.name.value === 'Cypher' || directive.name.value === 'cypher') {
                                    r.graphQuery = directive.arguments[0].value.value;
                                    if (fieldName == 'id') {
                                        r.graphQuery = r.graphQuery.replace(' as id', '');
                                        r.graphQuery = r.graphQuery.replace(' AS id', '');
                                    }
                                }
                                if (directive.name.value === 'id')
                                    r.graphDBIdArgName = r.name;
                            });
                        }

                        if (field.arguments.length > 0) {
                            field.arguments.forEach(arg => {
                                if (arg.type.kind === 'NamedType') {
                                    getSchemaInputTypeArgs(arg.type.name.value, r);
                                } else if (arg.type.kind === 'NonNullType') {
                                    getSchemaInputTypeArgs(arg.type.type.name.value, r);
                                } else if (arg.type.kind === 'ListType') {
                                    getSchemaInputTypeArgs(arg.type.type.type.name.value, r);
                                } else if (arg.type.type.name.value === 'String' || arg.type.type.name.value === 'Int' || arg.type.type.name.value === 'ID') {
                                    r.args.push({name: arg.name.value, type: arg.type.type.name.value});
                                } else {
                                    // GraphQL type input                        
                                }
                            });
                        }
                    }
                });

            }
        }
    });

    schemaDataModel.definitions.forEach(def => {
        if (def.kind === 'ObjectTypeDefinition') {
            if (def.name.value === r.type) {
                r.isSchemaType = true;
            }
        }
    });

    if (!r.type) {
        // not throwing error here as the type is not currently used to determine the cypher query
        // but logging for troubleshooting purposes
        console.log(`GraphQL field type not found - field: ${fieldName} type: ${typeName} path: ${pathName}.`);
    }

    return r;
}


function setOptionsInSchemaInfo(fields, schemaInfo) {
    fields.filter(field => field.name.value === 'limit' || field.name.value === 'offset')
        .forEach(field => {
            const value = extractPositiveIntegerFieldValue(field);
            if (field.name.value === 'limit') {
                schemaInfo.argOptionsLimit = value;
            } else if (field.name.value === 'offset') {
                schemaInfo.argOptionsOffset = value;
            }
            /* TODO 
            if (field.name.value == 'orderBy') {            
                schemaInfo.argOptionsOrderBy = field.value.value;
            }
            */
        });
}

function extractPositiveIntegerFieldValue(field) {
    if (field.value.kind === 'IntValue') {
        const value = Number(field.value.value);
        if (value >= 0) {
            return value;
        }
    }
    throw new GraphQLError(`The ${field.name.value} value must be a positive integer`);
}

function setSortInfo(fields, schemaInfo) {
    if (fields.length > 1) {
        // too many keys
        throw new Error('Cannot have more than one field in a single sort object. Please use multiple single-field sort objects instead');
    }

    if (fields[0]) {
        const field = fields[0];
        const fieldName = field.name.value;
        const direction = field.value.value.toUpperCase();
        schemaInfo.argOrderBy.push({field: fieldName, direction: direction});
    }
}

function createQueryFunctionMatchStatement(obj, matchStatements, querySchemaInfo) {
    if (querySchemaInfo.graphQuery != null) {
        var gq = querySchemaInfo.graphQuery.replaceAll('this', querySchemaInfo.pathName);
        obj.definitions[0].selectionSet.selections[0].arguments.forEach(arg => {
            const paramName = querySchemaInfo.pathName + '_' + arg.name.value;
            if (gq.includes(`'$${arg.name.value}'`)) {
                gq = gq.replaceAll(`'$${arg.name.value}'`, `$${paramName}`);
            } else {
                gq = gq.replaceAll(`$${arg.name.value}`, `$${paramName}`);
            }
            Object.assign(parameters, { [paramName]: arg.value.value });
        });

        matchStatements.push(gq);

    } else {
        const selection = obj.definitions[0].selectionSet.selections[0];
        replaceVariableArgsWithValues(selection, querySchemaInfo.variables);
        replaceFragmentSelections(selection, querySchemaInfo.fragments);
        const argsAndWhereClauses = extractQueryArgsAndWhereClauses(selection.arguments, querySchemaInfo);
        const queryArgs = argsAndWhereClauses?.queryArguments.length > 0 ? `{${argsAndWhereClauses.queryArguments.join(',')}}` : '';
        const whereClause = argsAndWhereClauses?.whereClauses.length > 0 ? ` WHERE ${argsAndWhereClauses.whereClauses.join(' AND ')}` : '';
        const sortClause = querySchemaInfo.argOrderBy.length > 0 ? ` ORDER BY ${querySchemaInfo.argOrderBy.map(orderBy => `${orderBy.field === querySchemaInfo.graphDBIdArgName ? `ID(${querySchemaInfo.pathName})` : `${querySchemaInfo.pathName}.${orderBy.field}`} ${orderBy.direction}`).join(', ')}` : '';
        const skipClause = typeof querySchemaInfo.argOptionsOffset === 'number' ? ` SKIP ${querySchemaInfo.argOptionsOffset}` : '';
        const limitClause = typeof querySchemaInfo.argOptionsLimit === 'number' ? ` LIMIT ${querySchemaInfo.argOptionsLimit}` : '';
        const withClause = sortClause || limitClause || skipClause ? ` WITH ${querySchemaInfo.pathName}${sortClause}${skipClause}${limitClause}` : '';
        matchStatements.push(`MATCH (${querySchemaInfo.pathName}:\`${querySchemaInfo.returnTypeAlias}\`${queryArgs})${whereClause}${withClause}`);
    }

    withStatements.push({carryOver: querySchemaInfo.pathName, inLevel:'', content:''});
}


/**
 * Extracts cypher query arguments and where clauses from given graphQL selection arguments and schema information.
 * Will also set querySchemaInfo.argOptionsLimit if the selection arguments contain a query limit.
 * 
 * @param selectionArguments array of graphQL selection arguments
 * @param querySchemaInfo schema information for the query
 * @returns {{queryArguments: *[], whereClauses: *[]}}
 */
function extractQueryArgsAndWhereClauses(selectionArguments, querySchemaInfo) {
    const operationMap = new Map();
    operationMap.set('eq', '=');
    operationMap.set('contains', 'CONTAINS');
    operationMap.set('startsWith', 'STARTS WITH');
    operationMap.set('endsWith', 'ENDS WITH');
    
    const queryArguments = [];
    const whereClauses = [];
    selectionArguments.forEach(selectionArgument => {
        if (selectionArgument.name?.value === 'filter') {
            const filters = extractFiltersFromQueryArgumentFields(selectionArgument.value.fields, querySchemaInfo);
            // create a WHERE clause for each filter
            for (const filter of filters) {
                const paramName = querySchemaInfo.pathName + '_' + filter.name;
                Object.assign(parameters, { [paramName]: filter.value });
                let operation = '=';
                if (filter.operator && operationMap.has(filter.operator)) {
                    operation = operationMap.get(filter.operator);
                }
                if (filter.name === querySchemaInfo.graphDBIdArgName) {
                    whereClauses.push(`ID(${querySchemaInfo.pathName}) ${operation} $${paramName}`);
                } else {
                    whereClauses.push(`${querySchemaInfo.pathName}.${filter.name} ${operation} $${paramName}`);
                }
            }
        } else if (selectionArgument.name?.value === 'options' && selectionArgument.value?.kind === 'ObjectValue') {
            // TODO change to set limit value on the returned object instead of mutating the querySchemaInfo
            setOptionsInSchemaInfo(selectionArgument.value.fields, querySchemaInfo);
        } else if (selectionArgument.name?.value === 'sort' && selectionArgument.value?.kind === 'ListValue') {
            selectionArgument.value.values.forEach(sortItem => {
                if (sortItem.kind === 'ObjectValue') {
                    setSortInfo(sortItem.fields, querySchemaInfo);
                }
            })
        } else if (selectionArgument.name?.value && selectionArgument.value?.value) {
            const paramName = querySchemaInfo.pathName + '_' + selectionArgument.name.value;
            Object.assign(parameters, { [paramName]: selectionArgument.value.value });
            queryArguments.push(`${selectionArgument.name.value}: $${paramName}`);
        }
    });
    return { queryArguments: queryArguments, whereClauses: whereClauses };
}


function extractTextBetweenParentheses(str) {
    const match = str.match(/\(([^)]+)\)/);
    return match ? match[1] : ''; // Returns the content between the parentheses
}


function modifyVariableNames(query, name) {
    return query.replace(/\b(\w+)\b/g, function (match, p1, offset, string) {
        // Check if the matched word is preceded by '(', '[', '[:', or '(:'
        if (
            string[offset - 1] === '(' ||
            string[offset - 1] === '[' ||
            (string[offset - 2] === '[' && string[offset - 1] === ':') ||
            (string[offset - 2] === '(' && string[offset - 1] === ':')
        ) {
            return name + '_' + p1;
        }
        return match;
    });
}


function graphQueryRefactoring(lastNamePath, fieldSchemaInfo) {
    const r = { queryMatch:'', returnCarryOver: '', inLevel : '', returnAggregation: ''}
    const name = lastNamePath + '_' + fieldSchemaInfo.name;

    const statementParts = fieldSchemaInfo.graphQuery.split(' RETURN ');
    const returnStatement = statementParts[1];
    r.queryMatch = statementParts[0];

    r.queryMatch = modifyVariableNames(r.queryMatch, name);
    r.queryMatch = r.queryMatch.replace(name +'_this', lastNamePath);

    let returningName = '';
    let isAggregation = false;

    //check if includes aggregating functions 
    if (returnStatement.includes('(')) {
        returningName = extractTextBetweenParentheses(returnStatement);
        isAggregation = true;
    } else {
        returningName = returnStatement;
    }

    if (isAggregation) {
        r.returnAggregation = returnStatement.replace(returningName, name + '_' + returningName);
        r.inLevel = name;
        r.returnCarryOver = name + '_' + returningName;
    } else {
        r.returnCarryOver = name + '_' + returningName;
    }

    return r;
}


function createQueryFieldMatchStatement(fieldSchemaInfo, lastNamePath) {
    // solution until CALL subquery is supported in Neptune openCypher

    const refactored = graphQueryRefactoring(lastNamePath, fieldSchemaInfo);

    if (refactored.queryMatch.toUpperCase().includes('MATCH'))
        refactored.queryMatch = 'OPTIONAL ' + refactored.queryMatch;
    matchStatements.push(refactored.queryMatch);

    if ( refactored.returnAggregation != '' ) {
        const thisWithId = withStatements.push({carryOver: refactored.returnCarryOver, inLevel: '', content: `${refactored.returnAggregation} AS ${refactored.inLevel}`}) -1;
        let i = withStatements.findIndex(({carryOver}) => carryOver.startsWith(lastNamePath));

        withStatements[i].content += refactored.inLevel;

        for (let p = thisWithId -1; p > i; p--) {
            withStatements[p].inLevel += refactored.inLevel + ', ';
        }

    } else {
        // no new with, just add it to lastnamepath content
        // maybe not needed
    }

}


function createQueryFieldLeafStatement(fieldSchemaInfo, lastNamePath) {

    let i = withStatements.findIndex(({carryOver}) => carryOver.startsWith(lastNamePath));

    if (withStatements[i].content.slice(-2) != ', ' && withStatements[i].content.slice(-1) != '{' && withStatements[i].content != '' )
        withStatements[i].content += ', ';

    withStatements[i].content += fieldSchemaInfo.name + ':';

    if (fieldSchemaInfo.graphDBIdArgName === fieldSchemaInfo.name && fieldSchemaInfo.graphQuery == null) {
        withStatements[i].content += 'ID(' + lastNamePath + ')';
    } else {

        if (fieldSchemaInfo.graphQuery !=null ) {
            if (useCallSubquery) {
                matchStatements.push(` CALL { WITH ${lastNamePath} ${fieldSchemaInfo.graphQuery.replaceAll('this', lastNamePath)} AS ${lastNamePath + '_' + fieldSchemaInfo.name} }`);
                withStatements[i].content += ' ' + lastNamePath + '_' + fieldSchemaInfo.name;
            } else {
                createQueryFieldMatchStatement(fieldSchemaInfo, lastNamePath);
            }
        } else {
            withStatements[i].content += ' ' + lastNamePath + '.' + `\`${fieldSchemaInfo.alias}\``;
        }
    }
}


function createTypeFieldStatementAndRecurse({selection, fieldSchemaInfo, lastNamePath, lastType, variables = {}, fragments = {}}) {
    const schemaTypeInfo = getSchemaTypeInfo(lastType, fieldSchemaInfo.name, lastNamePath);

    // check if the field is a function with parameters, look for filters, options, and sort
    if (selection.arguments !== undefined) {
        selection.arguments.forEach(arg => {
            if (arg.value.kind === 'ObjectValue' && arg.name.value === 'options')
                setOptionsInSchemaInfo(arg.value.fields, fieldSchemaInfo);
        });
    }
    
    const argsAndWhereClauses = extractQueryArgsAndWhereClauses(selection.arguments, fieldSchemaInfo);
    const queryArgs = argsAndWhereClauses.queryArguments?.length > 0 ? `{${argsAndWhereClauses.queryArguments.join(',')}}` : '';
    const whereClause = argsAndWhereClauses.whereClauses?.length > 0 ? ` WHERE ${argsAndWhereClauses.whereClauses.join(' AND ')}` : '';
    const edgePath = schemaTypeInfo.isRelationship ? `\`${schemaTypeInfo.pathName}_${schemaTypeInfo.relationship.edgeType}\`` : '';
    const withClause = `${[lastNamePath, schemaTypeInfo.pathName, edgePath].filter(path => path !== '').join(', ')}`;
    const orderByClause = fieldSchemaInfo.argOrderBy?.length ? ` WITH ${withClause} ORDER BY ${fieldSchemaInfo.argOrderBy.map(orderBy => `${orderBy.field === fieldSchemaInfo.graphDBIdArgName ? `ID(${schemaTypeInfo.pathName})` : `${schemaTypeInfo.pathName}.${orderBy.field}`} ${orderBy.direction}`).join(', ')}` : '';

    if (schemaTypeInfo.isRelationship) {
        const arrows = ['<-', '-', '->'];
        if (schemaTypeInfo.relationship.direction !== 'IN') {
            arrows.shift();
        }
        matchStatements.push(`OPTIONAL MATCH (${lastNamePath})${arrows[0]}[\`${schemaTypeInfo.pathName}_${schemaTypeInfo.relationship.edgeType}\`:\`${schemaTypeInfo.relationship.edgeType}\`]${arrows[1]}(${schemaTypeInfo.pathName}:\`${schemaTypeInfo.typeAlias}\`${queryArgs})${whereClause}${orderByClause}`);
    }

    const thisWithId = withStatements.push({carryOver: schemaTypeInfo.pathName, inLevel: '', content: ''}) - 1;

    if (schemaTypeInfo.isArray) {
        // if the nested selection (optional match) did not produce results, return empty array
        // otherwise collect the results in an array
        withStatements[thisWithId].content += `CASE WHEN ${schemaTypeInfo.pathName} IS NULL THEN [] ELSE COLLECT(`;
    }

    withStatements[thisWithId].content += '{';
    selectionsRecurse({
        selections: selection.selectionSet.selections,
        lastNamePath: schemaTypeInfo.pathName,
        lastType: schemaTypeInfo.type,
        variables: variables,
        fragments: fragments
    });
    withStatements[thisWithId].content += '}';

    if (schemaTypeInfo.isArray) {
        const lowerBound = typeof fieldSchemaInfo.argOptionsOffset === 'number' ? fieldSchemaInfo.argOptionsOffset : null;
        let upperBound = typeof fieldSchemaInfo.argOptionsLimit === 'number' ? fieldSchemaInfo.argOptionsLimit : null;
        if (lowerBound != null && upperBound != null) {
            upperBound = lowerBound + upperBound;
        }
        const slice = (lowerBound != null || upperBound != null) ? `[${lowerBound ?? ''}..${upperBound ?? ''}]` : '';
        withStatements[thisWithId].content += `)${slice} END AS ${schemaTypeInfo.pathName}_collect`;
 
        let i = withStatements.findIndex(({carryOver}) => carryOver.startsWith(lastNamePath));

        if (withStatements[i].content.slice(-2) != ', ' && withStatements[i].content.slice(-1) != '{')
            withStatements[i].content += ', ';

        withStatements[i].content += schemaTypeInfo.name + ': ' + schemaTypeInfo.pathName + '_collect';

        for (let p = thisWithId -1; p > i; p--) {
            withStatements[p].inLevel += schemaTypeInfo.pathName + '_collect, ';
        }

    } else {
        withStatements[thisWithId].content += ' AS ' + schemaTypeInfo.pathName + '_one';
        let i = withStatements.findIndex(({carryOver}) => carryOver.startsWith(lastNamePath));

        if (withStatements[i].content.slice(-2) != ', ' && withStatements[i].content.slice(-1) != '{')
            withStatements[i].content += ', ';

        withStatements[i].content += schemaTypeInfo.name + ': ' + schemaTypeInfo.pathName + '_one';

        for (let p = thisWithId -1; p > i; p--) {
            withStatements[p].inLevel += schemaTypeInfo.pathName + '_one, ';
        }
    }
}


/**
 * Recursively processes query selections
 * @param {object} selections the query selections to process
 * @param {string} lastNamePath the last name path of the parent selection
 * @param {string} lastType the last type of the parent selection
 * @param {object} variables optional variables referenced in the query
 * @param {object} fragments optional fragment definitions referenced in the query
 */
function selectionsRecurse({selections, lastNamePath, lastType, variables = {}, fragments = {}}) {

    selections.forEach(selection => {
        // replace any selection references to variables with the variable values
        replaceVariableArgsWithValues(selection, variables);
        replaceFragmentSelections(selection, fragments);
        const fieldSchemaInfo = getSchemaFieldInfo(lastType, selection.name.value, lastNamePath);

        // check if is schema type
        if (!fieldSchemaInfo.isSchemaType) {
            createQueryFieldLeafStatement(fieldSchemaInfo, lastNamePath);
            // exit terminating recursion branch
            return
        }

        createTypeFieldStatementAndRecurse({
            selection: selection,
            fieldSchemaInfo: fieldSchemaInfo,
            lastNamePath: lastNamePath,
            lastType: lastType,
            variables: variables,
            fragments: fragments
        })
    });
};


function finalizeGraphQuery(matchStatements, withStatements, returnString) {
    // make a string out of match statements
    let ocMatchStatements = '';
    matchStatements.forEach(e => {
        ocMatchStatements += e + '\n';
    });
    ocMatchStatements = ocMatchStatements.substring(0, ocMatchStatements.length - 1);

    let ocWithStatements = '';
    let carryOvers = '';
    let withToReverse = [];
    for (let i = 1; i < withStatements.length; i++) {
        carryOvers += withStatements[i - 1].carryOver + ', ';
        withToReverse.push('\n' + 'WITH ' + carryOvers + withStatements[i].inLevel + withStatements[i].content);
    }

    for(let i = withToReverse.length - 1; i >= 0; i--) {
        ocWithStatements += withToReverse[i];
    }

    // make a string out of return statement
    let ocReturnStatement = '';
    returnString.forEach(e => {
        ocReturnStatement = ocReturnStatement + e;
    });

    // make the oc query string
    return ocMatchStatements + ocWithStatements + '\nRETURN ' + ocReturnStatement;
}


function resolveGraphDBqueryForGraphQLQuery (obj, querySchemaInfo) {

    createQueryFunctionMatchStatement(obj, matchStatements, querySchemaInfo);

    // start processing the given query
    if (querySchemaInfo.returnIsArray) {
        returnString.push('collect(');
    }

    withStatements[0].content = '{';

    selectionsRecurse({
        selections: obj.definitions[0].selectionSet.selections[0].selectionSet.selections,
        lastNamePath: querySchemaInfo.pathName,
        lastType: querySchemaInfo.returnType,
        variables: querySchemaInfo.variables,
        fragments: querySchemaInfo.fragments
    });

    if (withStatements[0].content.slice(-2) == ', ')
        withStatements[0].content = withStatements[0].content.substring(0, withStatements[0].content.length - 2);

    withStatements[0].content += '}';

    returnString.push(withStatements[0].content);

    if (querySchemaInfo.returnIsArray) {
        returnString.push(')');
        if (querySchemaInfo.argOptionsLimit != null)
            //returnString.push(` LIMIT ${querySchemaInfo.argOptionsLimit}`);
            returnString.push(`[..${querySchemaInfo.argOptionsLimit}]`);
    } else {
        returnString.push(' LIMIT 1');
    }

    return finalizeGraphQuery(matchStatements, withStatements, returnString);
}

/**
 * Converts JavaScript values to GraphQL AST value nodes.
 * Handles primitive types, arrays, and objects by converting them into
 * their corresponding GraphQL AST representation.
 *
 * @param {*} value - The value to convert to a GraphQL AST node
 * @returns {Object} A GraphQL AST value node
 *
 * @example
 * // Convert a string
 * convertToValueNode('hello')
 * // Returns: { kind: 'StringValue', value: 'hello' }
 *
 * @example
 * // Convert a number
 * convertToValueNode(42)
 * // Returns: { kind: 'IntValue', value: '42' }
 */
function convertToValueNode(value) {
    if (!value) {
        return { kind: 'NullValue' };
    }

    if (typeof value === 'string') {
        return {
            kind: 'StringValue',
            value: value
        };
    }

    if (typeof value === 'number') {
        if (Number.isInteger(value)) {
            return {
                kind: 'IntValue',
                value: String(value)
            };
        }
        return {
            kind: 'FloatValue',
            value: String(value)
        };
    }

    if (typeof value === 'boolean') {
        return {
            kind: 'BooleanValue',
            value: value
        };
    }

    if (Array.isArray(value)) {
        return {
            kind: 'ListValue',
            values: value.map(item => convertToValueNode(item))
        };
    }

    if (typeof value === 'object') {
        return {
            kind: 'ObjectValue',
            fields: Object.entries(value).map(([key, val]) => ({
                kind: 'ObjectField',
                name: { kind: 'Name', value: key },
                value: convertToValueNode(val)
            }))
        };
    }

    return { kind: 'NullValue' };
}

/**
 * Replaces any variable references in the selection with the actual value from the variables object.
 * @param {object} selection the graphQL selection to replace variable references in
 * @param {object} variables the variables object
 */
function replaceVariableArgsWithValues(selection, variables = {}) {
    if (!selection?.arguments || !variables) {
        return;
    }

    selection.arguments.forEach(arg => {
        if (!arg.value) {
            return;
        }
        replaceVariableInValue(arg.value, variables);
    });
}

/**
 * Recursively replaces any variable references in a value node with the variable value
 * @param {Object} valueNode - The value node to process
 * @param {Object} variables - The variables object containing values to substitute
 */
function replaceVariableInValue(valueNode, variables = {}) {
    if (!valueNode || !variables) {
        return;
    }
    
    if (valueNode.kind === 'Variable' &&
        valueNode.name?.value &&
        variables.hasOwnProperty(valueNode.name.value)) {
        // replace the variable with actual value
        Object.assign(valueNode, convertToValueNode(variables[valueNode.name.value]));
        return;
    }
    
    if (valueNode.kind === 'ObjectValue' && valueNode.fields) {
        // replace any variables in the object value fields
        valueNode.fields.forEach(field => {
            replaceVariableInValue(field.value, variables);
        });
        return;
    }
    
    if (valueNode.kind === 'ListValue' && valueNode.values) {
        // replace any variables in the list values
        valueNode.values.forEach(value => {
            replaceVariableInValue(value, variables);
        });
        return;
    }
}

/**
 * Replaces any fragment references in the selection with the actual fragment selections.
 * @param selection the graphQL selection to replace fragment references in
 * @param fragments the fragment definitions object
 */
function replaceFragmentSelections(selection, fragments) {
    // Early return if no selection set or selections
    if (!selection?.selectionSet?.selections) {
        return;
    }

    // Find all fragment spreads referenced in query selection
    const fragmentSpreads = selection.selectionSet.selections.reduce((acc, fragmentSelection, index) => {
        if (fragmentSelection?.kind === 'FragmentSpread' && fragmentSelection?.name?.value) {
            if (fragments[fragmentSelection.name.value]) {
                acc.push({ fragmentSelection, index });
            } else {
                throw new GraphQLError(`Fragment ${fragmentSelection.name.value} not found`);
            }
        }
        return acc;
    }, []);

    // Process fragments in reverse order to maintain correct indices
    fragmentSpreads.reverse().forEach(({ fragmentSelection, index }) => {
        const fragment = fragments[fragmentSelection.name.value];
        if (!fragment?.selectionSet?.selections) {
            return;
        }
        // Replace fragment spread with actual fragment selections
        selection.selectionSet.selections.splice(index, 1, ...fragment.selectionSet.selections);
    });
}

/**
 * Extracts an array of cypher field name and value from the graphQL query argument fields.
 * @param queryArgumentFields the graphQL query argument fields
 * @param schemaInfo the schema info for the query
 * @returns {object[]}
 */
function extractCypherFieldsFromArgumentFields(queryArgumentFields, schemaInfo) {
    return queryArgumentFields.reduce((cypherFields, field) => {
        const matchingArg = schemaInfo.args?.find(arg => field.name?.value === arg.name);
        if (matchingArg) {
            let value = field.value?.value;
            if (field.value?.kind === 'IntValue' || field.value?.kind === 'FloatValue') {
                value = Number(value);
            }
            cypherFields.push({name: matchingArg.alias ?? matchingArg.name, value: value});
        }
        return cypherFields;
    }, []);
}

/**
 * Extracts an array of cypher filter name, value, operator from the graphQL query argument fields.
 * @param queryArgumentFields the graphQL query argument fields
 * @param schemaInfo the schema info for the query
 * @returns {object[]}
 */
function extractFiltersFromQueryArgumentFields(queryArgumentFields, schemaInfo) {
    return queryArgumentFields.reduce((filters, field) => {
        const matchingArg = schemaInfo.args?.find(arg => field.name?.value === arg.name)
        if (matchingArg) {
            let argValue = field.value?.value;
            let operator = 'eq';
            if (matchingArg.type === 'StringScalarFilters') {
                const stringScalarFilterValue = field.value?.fields?.find(f => f.kind === 'ObjectField' && f.value?.kind === 'StringValue');
                if (stringScalarFilterValue) {
                    argValue = stringScalarFilterValue.value.value;
                    operator = stringScalarFilterValue.name.value;
                }
            } else if (field.value?.kind === 'IntValue' || field.value?.kind === 'FloatValue') {
                argValue = Number(argValue);
            }
            filters.push({name: matchingArg.alias ?? matchingArg.name, value: argValue, operator: operator})
        }
        return filters;
    }, []);
}


function returnStringOnly(selections, querySchemaInfo) {
    withStatements.push({carryOver: querySchemaInfo.pathName, inLevel:'', content:''});
    selectionsRecurse({
        selections: selections,
        lastNamePath: querySchemaInfo.pathName,
        lastType: querySchemaInfo.returnType,
        variables: querySchemaInfo.variables,
        fragments: querySchemaInfo.fragments
    });
    return `{${withStatements[0].content}}`
}

/**
 * Processes a query selection and returns a string representation of the cypher return block.
 * @param selection the query selection to process
 * @param querySchemaInfo the schema info for the query
 * @returns {string} the cypher return block string
 */
function getReturnBlockFromSelection(selection, querySchemaInfo) {
    replaceFragmentSelections(selection, querySchemaInfo.fragments);
    return returnStringOnly(selection.selectionSet.selections, querySchemaInfo);
}

function resolveGraphDBqueryForGraphQLMutation (queryAst, querySchemaInfo) {

    // create
    if (querySchemaInfo.name.endsWith(`create${querySchemaInfo.returnType}`) && !querySchemaInfo.graphQuery) {
        const queryFields = extractCypherFieldsFromArgumentFields(queryAst.definitions[0].selectionSet.selections[0].arguments[0].value.fields, querySchemaInfo);
        const formattedQueryFields = queryFields.map(arg => {
            const param = querySchemaInfo.pathName + '_' + arg.name;
            Object.assign(parameters, { [param]: arg.value });
            return `${arg.name}: $${param}`;
        }).join(', ');
        
        const nodeName = querySchemaInfo.name + '_' + querySchemaInfo.returnType;
        let returnBlock = `ID(${nodeName})`;
        if (queryAst.definitions[0].selectionSet.selections[0].selectionSet) {
            returnBlock = getReturnBlockFromSelection(queryAst.definitions[0].selectionSet.selections[0], querySchemaInfo);
        }
        return `CREATE (${nodeName}:\`${querySchemaInfo.returnTypeAlias}\` {${formattedQueryFields}})\nRETURN ${returnBlock}`;
    }

    // update
    if (querySchemaInfo.name.endsWith(`update${querySchemaInfo.returnType}`) && !querySchemaInfo.graphQuery) {
        const nameWithoutUpdate = querySchemaInfo.name.split('update').pop();
        if (getTypeDefs(nameWithoutUpdate).length) {
            const queryFields = extractCypherFieldsFromArgumentFields(queryAst.definitions[0].selectionSet.selections[0].arguments[0].value.fields, querySchemaInfo);
            
            const idField = queryFields.find(arg => arg.name === querySchemaInfo.graphDBIdArgName);
            const nodeID = idField.value;
            const nodeName = querySchemaInfo.name + '_' + querySchemaInfo.returnType;
            const idParam  = `${nodeName}_${idField.name}`;
            Object.assign(parameters, {[idParam]: nodeID});
            
            let returnBlock = `ID(${nodeName})`;
            if (queryAst.definitions[0].selectionSet.selections[0].selectionSet) {
                returnBlock = getReturnBlockFromSelection(queryAst.definitions[0].selectionSet.selections[0], querySchemaInfo);
            }
            // :( SET += is not working, so let's work around it.
            //let ocQuery = `MATCH (${nodeName}) WHERE ID(${nodeName}) = '${nodeID}' SET ${nodeName} += {${inputFields}} RETURN ${returnBlock}`;
            // workaround:
            const formattedFields = queryFields.filter(arg => {
            return arg.name !== querySchemaInfo.graphDBIdArgName;
            }).map(arg => {
                const param = querySchemaInfo.pathName + '_' + arg.name;
                Object.assign(parameters, { [param]: arg.value });
                return `${nodeName}.${arg.name} = $${param}`;
            }).join(', ');
            // FIXME handle update mutations with selection set that contains an edge
            // example:
            // updateNodeAirport(input: $input) {
            //     id
            //     airportRoutesIn {
            //       code
            //     }
            //   }
            return `MATCH (${nodeName})\nWHERE ID(${nodeName}) = $${idParam}\nSET ${formattedFields}\nRETURN ${returnBlock}`;
        }
    }

    // delete
    if (querySchemaInfo.name.includes('delete') && querySchemaInfo.returnType === 'Boolean' && !querySchemaInfo.graphQuery) {
        const nameWithoutDelete = querySchemaInfo.name.split('delete').pop();
        if (getTypeDefs(nameWithoutDelete).length) {
            const nodeID = queryAst.definitions[0].selectionSet.selections[0].arguments[0].value.value;
            const nodeName = querySchemaInfo.name + '_' + querySchemaInfo.returnType;
            let param  = nodeName + '_' + 'whereId';
            Object.assign(parameters, {[param]: nodeID});
            const ocQuery = `MATCH (${nodeName})\nWHERE ID(${nodeName}) = $${param}\nDETACH DELETE ${nodeName}\nRETURN true`;
            return ocQuery;
        }
    }

    // connect
    if (querySchemaInfo.name.includes('connect') && querySchemaInfo.name.endsWith(`Through${querySchemaInfo.returnType}`) && querySchemaInfo.graphQuery == null) {
        let fromID = queryAst.definitions[0].selectionSet.selections[0].arguments[0].value.value;
        let toID = queryAst.definitions[0].selectionSet.selections[0].arguments[1].value.value;
        const edgeType = querySchemaInfo.name.match(new RegExp('Through' + "(.*)" + ''))[1];
        const edgeName = querySchemaInfo.name + '_' + querySchemaInfo.returnType;
        const edgeTypeAlias = getTypeAlias(edgeType);
        const returnBlock = getReturnBlockFromSelection(queryAst.definitions[0].selectionSet.selections[0], querySchemaInfo);

        let paramFromId  = edgeName + '_' + 'whereFromId';
        let paramToId  = edgeName + '_' + 'whereToId';
        Object.assign(parameters, {[paramFromId]: fromID});
        Object.assign(parameters, {[paramToId]: toID});
        
        const ocQuery = `MATCH (from), (to)\nWHERE ID(from) = $${paramFromId} AND ID(to) = $${paramToId}\nCREATE (from)-[${edgeName}:\`${edgeTypeAlias}\`]->(to)\nRETURN ${returnBlock}`;
        return ocQuery;
    }

    // update connection
    if (querySchemaInfo.name.includes(`update${querySchemaInfo.returnType}Connection`) && querySchemaInfo.graphQuery == null) {
        let fromID = queryAst.definitions[0].selectionSet.selections[0].arguments[0].value.value;
        let toID = queryAst.definitions[0].selectionSet.selections[0].arguments[1].value.value;
        let edgeType = querySchemaInfo.name.match(new RegExp('update' + "(.*)" + 'Connection'))[1];
        let edgeTypeAlias = getTypeAlias(edgeType);
        const edgeName = querySchemaInfo.name + '_' + querySchemaInfo.returnType;
        let returnBlock = `ID(${edgeName})`;
        if (queryAst.definitions[0].selectionSet.selections[0].selectionSet) {
            returnBlock = getReturnBlockFromSelection(queryAst.definitions[0].selectionSet.selections[0], querySchemaInfo);
        }
        const fields = extractCypherFieldsFromArgumentFields(queryAst.definitions[0].selectionSet.selections[0].arguments[2].value.fields, querySchemaInfo);
        const formattedFields = fields.map(field => {
            const param = querySchemaInfo.pathName + '_' + field.name;
            Object.assign(parameters, { [param]: field.value });
            return `${edgeName}.${field.name} = $${param}`;
        }).join(',');

        const paramFromId  = edgeName + '_' + 'whereFromId';
        const paramToId  = edgeName + '_' + 'whereToId';
        Object.assign(parameters, {[paramFromId]: fromID});
        Object.assign(parameters, {[paramToId]: toID});

        const ocQuery = `MATCH (from)-[${edgeName}:\`${edgeTypeAlias}\`]->(to)\nWHERE ID(from) = $${paramFromId} AND ID(to) = $${paramToId}\nSET ${formattedFields}\nRETURN ${returnBlock}`;
        return  ocQuery;
    }

    // delete connection
    if (querySchemaInfo.name.includes('delete') && querySchemaInfo.name.includes('ConnectionFrom') && querySchemaInfo.graphQuery == null) {
        let fromID = queryAst.definitions[0].selectionSet.selections[0].arguments[0].value.value;
        let toID = queryAst.definitions[0].selectionSet.selections[0].arguments[1].value.value;
        const edgeName = querySchemaInfo.name + '_' + querySchemaInfo.returnType;

        const paramFromId  = edgeName + '_' + 'whereFromId';
        const paramToId  = edgeName + '_' + 'whereToId';
        Object.assign(parameters, {[paramFromId]: fromID});
        Object.assign(parameters, {[paramToId]: toID});

        const ocQuery = `MATCH (from)-[${edgeName}]->(to)\nWHERE ID(from) = $${paramFromId} AND ID(to) = $${paramToId}\nDELETE ${edgeName}\nRETURN true`;
        return  ocQuery;
    }

    // graph query directive
    if (querySchemaInfo.graphQuery != null) {

        let ocQuery = querySchemaInfo.graphQuery;

        if (ocQuery.includes('$input')) {
            const inputFields = extractCypherFieldsFromArgumentFields(queryAst.definitions[0].selectionSet.selections[0].arguments[0].value.fields, querySchemaInfo);
            const formattedFields = inputFields.map(field => {
                const param = querySchemaInfo.pathName + '_' + field.name;
                Object.assign(parameters, { [param]: field.value });
                return `${field.name}: $${param}`;
            }).join(', ');
            
            ocQuery = ocQuery.replace('$input', formattedFields);
        } else {
            queryAst.definitions[0].selectionSet.selections[0].arguments.forEach(arg => {
                const paramName = querySchemaInfo.pathName + '_' + arg.name.value;
                if (ocQuery.includes(`'$${arg.name.value}'`)) {
                    ocQuery = ocQuery.replaceAll(`'$${arg.name.value}'`, `$${paramName}`);
                } else {
                    ocQuery = ocQuery.replaceAll(`$${arg.name.value}`, `$${paramName}`);
                }
                Object.assign(parameters, { [paramName]: arg.value.value });
            });
        }

        if (ocQuery.includes('RETURN')) {
            const statements = ocQuery.split(' RETURN ');
            const entityName = querySchemaInfo.name + '_' + querySchemaInfo.returnType;
            const body = statements[0].replace("this", entityName);
            const returnBlock = returnStringOnly(queryAst.definitions[0].selectionSet.selections[0].selectionSet.selections, querySchemaInfo);
            ocQuery = body + '\nRETURN ' + returnBlock;
        }

        return ocQuery;
    }

    console.error(`Could not resolve cypher query for ${querySchemaInfo.name}`);
    return '';
}


function resolveOpenCypherQuery(obj, querySchemaInfo) {
    let ocQuery = '';

    // clear 
    matchStatements.splice(0,matchStatements.length);
    withStatements.splice(0,withStatements.length);
    returnString.splice(0, returnString.length);
    parameters = {};

    if (querySchemaInfo.type === 'Query') {
        ocQuery = resolveGraphDBqueryForGraphQLQuery(obj, querySchemaInfo);
    }

    if (querySchemaInfo.type === 'Mutation') {
        ocQuery = resolveGraphDBqueryForGraphQLMutation(obj, querySchemaInfo);
    }

    return ocQuery;
}


export function gremlinElementToJson(o, fieldsAlias) {
    // A Gremlin g:Map encodes its entries as a flat [key, value, key, value, ...] array. Keys
    // are either a typed T token (label/id) or a plain property-name string; values are either a
    // plain string or a typed scalar. Build a plain object and serialise it with JSON.stringify
    // so string values are escaped rather than concatenated into the output verbatim.
    const result = {};
    let currentKey = null;
    let expectKey = true;
    o['@value'].forEach(v => {
        if (v['@value'] != undefined) {
            if (v['@value'] == 'label') {
                currentKey = 'type';
                expectKey = false;
            } else if (v['@value'] == 'id') {
                currentKey = fieldsAlias['id'];
                expectKey = false;
            } else {
                if (v['@type'] == 'g:Int32' || v['@type'] == 'g:Double' || v['@type'] == 'g:Int64') {
                    result[currentKey] = v['@value'];
                }
                expectKey = true;
            }
        } else {
            if (expectKey) {
                currentKey = fieldsAlias[v];
                expectKey = false;
            } else {
                result[currentKey] = v;
                expectKey = true;
            }
        }
    });
    return JSON.stringify(result);
}


export function refactorGremlinqueryOutput(queryResult, fieldsAlias) {

    //const r = JSON.parse(queryResult).result.data;
    const r = queryResult;

    if (r['@value'].length === 0) {
        // A gremlin query that matched nothing returns an empty result set. Return a JSON
        // null so the caller resolves the field to null, instead of throwing while reading
        // an element that is not present.
        return 'null';
    }

    let data = '';
    let isScalar = false;
    let isOneElement = false;
    let isArray = false;

    if (r['@value'].length == 1) {
        if (r['@value'][0]['@type'] == 'g:Map')
            isOneElement = true;
        else if (r['@value'][0]['@type'] == 'g:List')
            isArray = true;
        else
            isScalar = true
    }

    if (isScalar) {
        data =  r['@value'][0]['@value'];
    } else if (isOneElement) {
        data += gremlinElementToJson(r['@value'][0], fieldsAlias);
    } else {
        data += '[';

        r['@value'][0]['@value'].forEach(e => {
            try {
                data += gremlinElementToJson(e, fieldsAlias);
                data +=',\n';
            } catch {}
        });

        data = data.substring(0, data.length - 2);
        data += ']';
    }

    return data;
}


function getFieldsAlias(typeName) {
    const r = {};

    schemaDataModel.definitions.forEach(def => {
        if (def.kind === 'ObjectTypeDefinition') {
            if (def.name.value === typeName) {
                def.fields.forEach(field => {
                    let alias = field.name.value;
                    if (field.directives.length > 0) {
                        field.directives.forEach(directive => {
                            if (directive.name.value === 'alias') {
                                alias = directive.arguments[0].value.value;
                            }
                            if (directive.name.value === 'id') {
                                alias = 'id';
                            }
                        });
                    }
                    r[alias] = field.name.value;
                });

            }
        }
    });

    return r;
}


const GREMLIN_ESCAPES = {
    '\\': '\\\\',
    "'": "\\'",
    '"': '\\"',
    '\n': '\\n',
    '\t': '\\t'
};


/**
 * Matches a `@graphQuery` argument placeholder: quoted as `'$name'` or `"$name"`, or bare
 * as `$name`. The name follows the graphQL rule for argument names.
 *
 * The quote character is captured and back-referenced (`\1`) so a placeholder is treated as
 * quoted only when wrapped in a matching pair of quotes. A placeholder written with either
 * quote style resolves to the same single-quoted literal.
 */
const GREMLIN_ARGUMENT_PLACEHOLDER = /(['"])\$([_A-Za-z][_0-9A-Za-z]*)\1|\$([_A-Za-z][_0-9A-Za-z]*)/g;


/**
 * Escapes a value for inclusion in a Gremlin single-quoted string literal.
 *
 * Neptune's Gremlin endpoint does not support query bindings, so argument values are
 * inlined into the query text. Backslash and both quote characters are escaped so the value
 * is represented faithfully as string content whichever quote style surrounds it. Newline
 * and tab use their named escapes; any other control character is emitted as \uXXXX.
 *
 * `$` is deliberately not escaped. Neptune accepts it bare and rejects `\$` with a parse
 * error, even though the Groovy escaping rules its documentation references include `\$`.
 *
 * @param {string} value the raw value
 * @returns {string} the escaped value, without surrounding quotes
 */
function escapeGremlinStringLiteral(value) {
    return value.replace(/[\\'"\u0000-\u001f\u007f]/g, ch =>
        GREMLIN_ESCAPES[ch] ?? '\\u' + ch.codePointAt(0).toString(16).padStart(4, '0'));
}


/**
 * Converts a graphQL argument value node into a Gremlin literal.
 *
 * @param {object} valueNode a graphQL AST value node
 * @returns {string} a Gremlin literal
 */
function toGremlinLiteral(valueNode, quoted) {
    switch (valueNode.kind) {
        case 'IntValue':
        case 'FloatValue':
            // a quoted placeholder means the schema author wants a string, which matters for
            // ID arguments that the graphQL parser reads as numbers
            return quoted ? `'${escapeGremlinStringLiteral(String(valueNode.value))}'` : valueNode.value;
        case 'BooleanValue':
            return valueNode.value ? 'true' : 'false';
        case 'StringValue':
        case 'EnumValue':
            return `'${escapeGremlinStringLiteral(valueNode.value)}'`;
        default:
            throw new Error(`Unsupported argument type for a Gremlin @graphQuery: ${valueNode.kind}`);
    }
}


/**
 * Validates that every argument placeholder in a Gremlin `@graphQuery` statement is isolated:
 * a complete quoted token (`'$name'` or `"$name"`) or a standalone bare `$name`. A placeholder
 * embedded in a string literal that also holds other text (for example `'K$code'`,
 * `'airport-$id'`, `' $code '` or `'say "$code" here'`) is rejected.
 *
 * Such a placeholder is unsafe regardless of escaping: the substituted value is emitted as its
 * own quoted literal, and those quotes close the string the author opened, leaving the value in
 * code position where the escaping of quotes and backslashes never applies. Only names that are
 * declared arguments are treated as placeholders; a literal `$text` that is not an argument is
 * left alone.
 *
 * @param {string} statement the Gremlin @graphQuery statement
 * @param {Iterable<string>} argNames the field's declared (and/or supplied) argument names
 * @throws {GraphQLError} when an argument placeholder is embedded in a larger string literal
 */
export function assertGremlinArgumentPlaceholdersAreIsolated(statement, argNames) {
    const args = new Set(argNames);
    if (args.size === 0) {
        return;
    }
    const placeholder = /\$([_A-Za-z][_0-9A-Za-z]*)/g;
    let i = 0;
    while (i < statement.length) {
        const quote = statement[i];
        if (quote !== "'" && quote !== '"') {
            i++;
            continue;
        }
        // Read the string literal body. A backslash escapes the next character, and the other
        // quote character is literal content inside this string.
        let j = i + 1;
        let body = '';
        let closed = false;
        while (j < statement.length) {
            const c = statement[j];
            if (c === '\\') {
                body += c + (statement[j + 1] ?? '');
                j += 2;
                continue;
            }
            if (c === quote) {
                closed = true;
                break;
            }
            body += c;
            j++;
        }
        const names = [...body.matchAll(placeholder)].map(m => m[1]).filter(name => args.has(name));
        if (names.length > 0) {
            const isCompleteToken = /^\$[_A-Za-z][_0-9A-Za-z]*$/.test(body) && args.has(body.slice(1));
            if (!isCompleteToken) {
                const name = names[0];
                throw new GraphQLError(
                    `Unsupported Gremlin @graphQuery argument placeholder $${name}: a placeholder must be a ` +
                    `complete quoted value ('$${name}' or "$${name}") or a bare $${name}, not embedded in a ` +
                    `string with other text (${quote}${body}${closed ? quote : ''}).`);
            }
        }
        i = closed ? j + 1 : statement.length;
    }
}


function resolveGremlinQuery(obj, querySchemaInfo) {
    let gremlinQuery = {
        query:'',
        language: 'gremlin',
        parameters: {},
        refactorOutput: null,
        fieldsAlias: getFieldsAlias(querySchemaInfo.returnType) };

    // Inline argument values as escaped literals.
    const selection = obj.definitions[0].selectionSet.selections[0];
    replaceVariableArgsWithValues(selection, querySchemaInfo.variables);
    const argumentsByName = new Map(selection.arguments.map(arg => [arg.name.value, arg.value]));

    // Reject a placeholder embedded in a string literal with other text before substituting:
    // its value would break out of the author's string regardless of escaping. Only complete
    // quoted tokens and standalone bare placeholders are allowed.
    assertGremlinArgumentPlaceholdersAreIsolated(
        querySchemaInfo.graphQuery,
        new Set([...argumentsByName.keys(), ...(querySchemaInfo.args ?? []).map(arg => arg.name)]));

    // A single pass over the statement: replacement text is not rescanned, so a `$` in a
    // value is not matched as another placeholder, and argument names that share a prefix do
    // not match each other. A placeholder written with quotes, single or double, yields a
    // single-quoted literal; a bare placeholder yields a number for a numeric value and a
    // single-quoted literal otherwise.
    gremlinQuery.query = querySchemaInfo.graphQuery.replace(
        GREMLIN_ARGUMENT_PLACEHOLDER,
        (match, quoteChar, quotedName, bareName) => {
            const valueNode = argumentsByName.get(quotedName ?? bareName);
            return valueNode === undefined ? match : toGremlinLiteral(valueNode, quotedName !== undefined);
        });

    return gremlinQuery;
}


function parseQueryInput(queryObjOrStr) {
    // Backwards compatibility
    if (typeof queryObjOrStr === 'string') {
        return parse(queryObjOrStr);
    }

    // Already in AST format
    return queryObjOrStr;
}


/**
 * Accepts a GraphQL document or query string and outputs the graphDB query.
 *
 * @param {(Object|string)} queryObjOrStr the GraphQL document containing an operation to resolve
 * @param {object} variables optional query variables
 * @param {object} fragments optional query fragments
 * @returns {string} resolved graph db query
 */
export function resolveGraphDBQuery({queryObjOrStr, variables = {}, fragments = {}}) {
    let executeQuery =  { query:'', parameters: {}, language: 'opencypher', refactorOutput: null };

    const obj = parseQueryInput(queryObjOrStr);

    const querySchemaInfo = getSchemaQueryInfo(obj.definitions[0].selectionSet.selections[0].name.value);
    querySchemaInfo.variables = variables;
    querySchemaInfo.fragments = fragments;

    if (querySchemaInfo.graphQuery != null) {
        if (querySchemaInfo.graphQuery.startsWith('g.V')) {
            executeQuery.language = 'gremlin'
        }
    }

    if (executeQuery.language == 'opencypher') {
        executeQuery.query = resolveOpenCypherQuery(obj, querySchemaInfo);
        executeQuery.parameters = parameters;
    }

    if (executeQuery.language == 'gremlin') {
        executeQuery = resolveGremlinQuery(obj, querySchemaInfo);
    }

    return executeQuery;
}
